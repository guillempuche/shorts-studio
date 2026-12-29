// `audio music`: music from the approved script's `music:` line, as the post's whole audio (its
// beats are then cut on its rhythm) or, with `under`, as a bed under its voice-over, mixed into the
// draft and its own track in the CapCut export.
//
// A track is paid in one go, reserved first, and kept as it came in `audio/music-parts/`, named
// by what was asked, so asking again for the same costs nothing. It's then set to its loudness:
// the mix's own, or `MUSIC.underVoiceLu` under the voice for a bed.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AttemptLine } from "@shorts-studio/domain/attempts";
import { MUSIC, VOICE } from "@shorts-studio/domain/audio/numbers";
import { musicAmount } from "@shorts-studio/domain/models";
import type { Post } from "@shorts-studio/domain/post";
import {
	agentStep,
	ensureDir,
	fail,
	fileHash,
	hashOf,
	MediaTools,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { MusicMaker } from "../audio/ports.ts";
import type { Context } from "../context.ts";
import { audioAttemptFile, recordPostAttempt } from "../history.ts";
import { Budget, budgetFor, budgetLine, paidCall } from "../ledger.ts";
import {
	LengthWarningsField,
	lengthWarningLines,
	lengthWarningsOf,
	remakeMusic,
	shorterMusic,
} from "../length-warnings.ts";
import { chooseModel, costOf, type NamedModel } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { postDir, readPost, refuseArchived, withImagesLock } from "../post-store.ts";
import { withRequestSlot } from "../slots.ts";
import {
	PRICE_ONLY,
	planBeforeApproval,
	WaitsForField,
	waitForApproval,
	waitsForLine,
} from "./before-approval.ts";
import { checkCanPay, checkScriptApproved, markFromScript, refuseSilent } from "./paid-audio.ts";
import { NextFields, nextAfterDryRun, nextOf } from "./post.ts";

const PARTS_DIR = join("audio", "music-parts");

type Maker = MusicMaker["Service"];
type Track = "audio" | "bed";

/** What a run makes: the prompt, its length and model, and whether the track is here already. */
interface Plan {
	readonly track: Track;
	readonly prompt: string;
	readonly seconds: number;
	readonly model: NamedModel;
	readonly id: string;
	/** As it came from the provider, relative to the post's folder. */
	readonly raw: string;
	readonly cached: boolean;
	readonly cost: ReturnType<typeof costOf>;
}

/** The length to ask for: as given for the post's audio, the voice-over's for a bed. */
const secondsFor = Effect.fnUntraced(function* (
	post: Post,
	track: Track,
	asked: number | undefined,
) {
	if (track === "bed") {
		const voice = post.audio;
		if (voice === undefined || voice.kind !== "speech") {
			return yield* fail(
				"usage",
				`${post.slug} has no voice-over for music to go under.`,
				`Make it first: audio voice --post ${post.slug} --dry-run`,
			);
		}
		// A second more, so the bed never stops before the voice.
		return Math.ceil(voice.durationSec) + 1;
	}
	const audio = post.audio;
	const isEarlierMusic = audio?.attempt !== undefined && audio.kind === "music";
	if (audio !== undefined && !isEarlierMusic) {
		return yield* fail(
			"conflict",
			`${post.slug} has audio already (${audio.source}), so no music was made in its place.`,
			`For music under it, run audio music --post ${post.slug} --under.`,
		);
	}
	if (asked === undefined) {
		return yield* fail(
			"usage",
			"Music for the whole post needs its length.",
			"Pass --seconds, e.g. --seconds 30.",
		);
	}
	return asked;
});

/**
 * What music a run makes, priced. It checks the approval first and is the only planner here, so
 * nothing unapproved can be paid for.
 */
const planApproved = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	maker: Maker,
	input: {
		readonly under: boolean;
		readonly seconds?: number | undefined;
		readonly model?: string | undefined;
	},
) {
	yield* checkScriptApproved(post, "audio music");
	const prompt = post.script?.spoken?.music;
	if (prompt === undefined) {
		return yield* fail(
			"usage",
			`${post.slug}'s script doesn't say what music it wants.`,
			"Put music: <what it sounds like> at its top, e.g. music: slow warm piano, save it with script set, and ask the user to approve it.",
		);
	}
	const track: Track = input.under ? "bed" : "audio";
	const seconds = yield* secondsFor(post, track, input.seconds);
	const model = yield* chooseModel(ctx, maker, "music", input.model);
	const limits = model.music;
	if (limits !== undefined && (seconds < limits.minSec || seconds > limits.maxSec)) {
		return yield* fail(
			"usage",
			`${model.name} makes music of ${limits.minSec}–${limits.maxSec} s, and this needs ${seconds} s, so nothing was spent.`,
			track === "bed"
				? "Cut the voice-over shorter, or use a model that makes longer music."
				: `Pass --seconds within ${limits.minSec}–${limits.maxSec}.`,
		);
	}
	const id = hashOf("music", maker.provider, model.name, prompt, seconds, track).slice(0, 12);
	const raw = join(PARTS_DIR, `${id}.mp3`);
	return {
		track,
		prompt,
		seconds,
		model,
		id,
		raw,
		cached: existsSync(join(postDir(ctx, post.slug), raw)),
		cost: costOf(model, musicAmount(model, seconds)),
	} satisfies Plan;
});

const estimateOf = (plan: Plan): number => (plan.cached ? 0 : roundUsd(plan.cost.usd));

/**
 * Music as the post's whole audio, past a platform's limit; a bed lasts as long as its voice-over.
 * Before paying, the agent asks for less itself; once paid, more music is the user's call.
 */
const musicLengthWarnings = (post: Post, plan: Plan, seconds: number, mode: RunMode) => {
	if (plan.track === "bed") return {};
	const fix = mode.dryRun ? shorterMusic(post.slug) : remakeMusic(post.slug);
	return lengthWarningsOf(post, seconds, fix);
};

/** Sets the track to its loudness, keeps it as a `music` attempt and puts it on the post. */
const keepTrack = Effect.fnUntraced(function* (ctx: Context, maker: Maker, post: Post, plan: Plan) {
	const dir = postDir(ctx, post.slug);
	const media = yield* MediaTools;
	const file = audioAttemptFile("music", plan.id);
	const current = plan.track === "bed" ? post.music : post.audio;
	if (current?.attempt === plan.id && existsSync(join(dir, file))) {
		return yield* markFromScript(ctx, post, plan.track === "bed" ? "music" : "audio");
	}
	yield* media.joinAudio({
		parts: [{ file: join(dir, plan.raw) }],
		output: join(dir, file),
		lufs: plan.track === "bed" ? VOICE.lufs - MUSIC.underVoiceLu : MUSIC.lufs,
	});
	yield* refuseSilent(join(dir, file), "The music");
	const hash = yield* fileHash(join(dir, file));
	const durationSec = yield* media.duration(join(dir, file));
	const line: AttemptLine = {
		type: "attempt",
		id: plan.id,
		at: ctx.now().toISOString(),
		job: "music",
		source: "generated",
		provider: maker.provider,
		model: plan.model.name,
		prompt: plan.prompt,
		seconds: plan.seconds,
		track: plan.track,
		usd: roundUsd(plan.cost.usd),
		file,
		hash,
		inputHash: plan.id,
		...(post.script === undefined ? {} : { script: post.script.hash }),
	};
	return yield* recordPostAttempt(ctx, post.slug, "audio music", line, (latest) => {
		const fromScript = latest.script === undefined ? {} : { fromScript: latest.script.hash };
		const made = {
			file,
			hash,
			origin: "ai" as const,
			durationSec,
			source: "audio music",
			attempt: plan.id,
			...fromScript,
		};
		// A bed belongs to the voice-over it was made for: a new one needs a new bed.
		const forVoice = latest.audio?.attempt === undefined ? {} : { forVoice: latest.audio.attempt };
		return plan.track === "bed"
			? { ...latest, music: { ...made, ...forVoice } }
			: { ...latest, audio: { ...made, kind: "music" as const } };
	});
});

/**
 * What the post's music, or its bed, costs, whether or not the user approved its script, the keys
 * it needs, and whether it's the music the post has already.
 */
export const musicPrice = Effect.fn("musicPrice")(function* (
	ctx: Context,
	post: Post,
	asked: { readonly under: boolean; readonly seconds?: number },
) {
	const maker = yield* MusicMaker;
	const { plan } = yield* planBeforeApproval(ctx, post, PRICE_ONLY, (post) =>
		planApproved(ctx, post, maker, asked),
	);
	return {
		usd: estimateOf(plan),
		keys: plan.cached ? [] : maker.keys,
		isCurrentAudio: plan.cached && plan.id === post.audio?.attempt,
	};
});

/** A minute of music, for a bed as long as a voice-over that isn't made yet. */
export const musicMinutePrice = Effect.fn("musicMinutePrice")(function* (ctx: Context) {
	const model = yield* chooseModel(ctx, yield* MusicMaker, "music", undefined);
	return roundUsd(costOf(model, musicAmount(model, 60)).usd);
});

export const audioMusic = defineOperation({
	name: "audio_music",
	description:
		"Make music from the script's music: line: the post's whole audio (with seconds; beats are then cut on its rhythm), or with under, a bed under its voice-over, mixed beneath the voice in the draft and its own track in the CapCut export. Asking again for the same music costs nothing. Warns (lengthWarnings) when the post's music, even on a dry run, runs past a platform's limit. Spends money, once the user approved the script: try dryRun first, which gives the price before that too.",
	params: {
		post: p.string("Post slug"),
		under: p.boolean("Make it a bed under the voice-over, as long as the voice-over"),
		seconds: p.optional(p.int("How long the post's music lasts, in seconds (not with under)")),
		model: p.optional(
			p.string("Music model (default: music.model in config.json, else the provider's)"),
		),
	},
	output: Schema.Struct({
		track: Schema.Literals(["audio", "bed"]),
		model: Schema.String,
		seconds: Schema.Int,
		estimateUsd: Schema.Finite,
		/** The same music was made before: it costs nothing. */
		cached: Schema.Boolean,
		dryRun: Schema.Boolean,
		budget: Schema.optionalKey(Budget),
		file: Schema.optionalKey(Schema.String),
		...LengthWarningsField,
		...WaitsForField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	pricesBeforeApproval: true,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("audio_music")(function* (input, ctx, mode: RunMode) {
		const maker = yield* MusicMaker;
		const first = yield* readPost(ctx, input.post);
		yield* refuseArchived(first, "audio music");
		const rowOf = (plan: Plan) => ({
			track: plan.track,
			model: plan.model.name,
			seconds: plan.seconds,
			estimateUsd: estimateOf(plan),
			cached: plan.cached,
		});

		if (mode.dryRun) {
			const { plan, refused } = yield* planBeforeApproval(ctx, first, mode, (post) =>
				planApproved(ctx, post, maker, input),
			);
			const budget = yield* budgetFor(
				ctx,
				{ post: first.slug, usd: estimateOf(plan) },
				{ plannedUsd: mode.plannedUsd, keys: plan.cached ? [] : maker.keys },
			);
			const realRun = agentStep(
				"audio_music",
				{
					post: first.slug,
					...(input.under ? { under: true } : { seconds: plan.seconds }),
					...(input.model === undefined ? {} : { model: input.model }),
				},
				plan.cached
					? { note: "it spends nothing" }
					: { yes: true, note: "once the user has seen the estimate" },
			);
			return {
				...rowOf(plan),
				dryRun: true,
				budget,
				...musicLengthWarnings(first, plan, plan.seconds, mode),
				...(refused === undefined
					? nextAfterDryRun(budget, realRun)
					: yield* waitForApproval(ctx, first, budget, refused)),
			};
		}

		const { post, plan } = yield* withImagesLock(
			ctx,
			input.post,
			"audio music",
			Effect.gen(function* () {
				const current = yield* readPost(ctx, input.post);
				const plan = yield* planApproved(ctx, current, maker, input);
				yield* checkCanPay(ctx, maker.keys, !plan.cached, mode);
				if (!plan.cached) {
					const bytes = yield* withRequestSlot(
						ctx,
						maker.provider,
						"audio music",
						input.post,
						paidCall(
							ctx,
							{ ...plan.cost, post: input.post, note: `music, ${plan.track}` },
							maker.compose(plan.model, { prompt: plan.prompt, seconds: plan.seconds }),
						),
					);
					yield* ensureDir(join(postDir(ctx, input.post), PARTS_DIR));
					yield* writeFileAtomic(join(postDir(ctx, input.post), plan.raw), bytes);
				}
				return { post: yield* keepTrack(ctx, maker, current, plan), plan };
			}),
		);
		const made = plan.track === "bed" ? post.music : post.audio;
		return {
			...rowOf(plan),
			dryRun: false,
			...(made === undefined
				? {}
				: {
						file: join(postDir(ctx, post.slug), made.file),
						...musicLengthWarnings(post, plan, made.durationSec, mode),
					}),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) => {
		const what = o.track === "bed" ? "a bed under the voice-over" : "the post's music";
		const cost = o.cached ? "already made, no cost" : `~${usd(o.estimateUsd)}`;
		const head = o.dryRun
			? `Would make ${what}: ${o.seconds} s with ${o.model} (${cost}).`
			: `Made ${what}: ${o.file} (${o.seconds} s with ${o.model}, ${cost}).`;
		const budget = o.budget === undefined ? "" : `\n${budgetLine(o.budget)}`;
		const warnings = lengthWarningLines(o.lengthWarnings).map((line) => `\n${line}`);
		return `${head}${budget}${warnings.join("")}${waitsForLine(o.waitsFor)}\nNext: ${o.next}`;
	},
});
