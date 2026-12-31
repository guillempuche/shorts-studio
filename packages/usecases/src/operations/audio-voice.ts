// `audio voice`: the approved script read aloud, line by line in each line's voice, as the post's
// audio. A voice-over then goes through `audio transcribe` like any speech.
//
// Each request is paid in one go (no provider keeps a request to fetch again), so each is reserved
// before it's sent and kept as a piece in `audio/voice-parts/`, named by what it says and how: a
// run stopped part-way pays again only for the pieces it didn't get back. The pieces and pauses
// are joined at one loudness into a file of its own, kept as a `voice` attempt.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { VOICE } from "@shorts-studio/domain/audio/numbers";
import { voiceAmount } from "@shorts-studio/domain/models";
import {
	type SegmentOrPause,
	segmentsOf,
	spokenScript,
	spokenSeconds,
	voicesOf,
} from "@shorts-studio/domain/spoken";
import {
	agentStep,
	ensureDir,
	fail,
	hashOf,
	MediaTools,
	type NextStep,
	readText,
	type ShortsError,
	typed,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import type { AttemptLine, Context, LibraryVoice, Post } from "@shorts-studio/manifest";
import {
	askToApproveAgain,
	defineOperation,
	ONCE_PRICED,
	p,
	postDir,
	type RunMode,
	readPost,
	recordPostAttempt,
	refuseArchived,
	scriptApprovalStep,
	withImagesLock,
	withRequestSlot,
} from "@shorts-studio/manifest";
import { Effect, Result, Schema } from "effect";
import { keepAudio } from "../audio/audio-file.ts";
import { VoiceMaker } from "../audio/ports.ts";
import { Budget, budgetFor, budgetLine, paidCall } from "../ledger.ts";
import {
	audioLengthWarnings,
	LengthWarningsField,
	lengthWarningLines,
	lengthWarningsOf,
	shortenApprovedScript,
	shortenScript,
} from "../length-warnings.ts";
import { chooseModel, costOf, type NamedModel } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import {
	PRICE_ONLY,
	planBeforeApproval,
	WaitsForField,
	waitForApproval,
	waitsForLine,
} from "./before-approval.ts";
import { cameBackSilent, checkCanPay, checkScriptApproved, markFromScript } from "./paid-audio.ts";
import { NextFields, nextAfterDryRun, nextOf } from "./post.ts";
import { voiceChanged } from "./script.ts";

const PARTS_DIR = join("audio", "voice-parts");

type Maker = VoiceMaker["Service"];

/** One request of the voice-over, priced, and whether its piece is already here. */
interface Piece {
	readonly kind: "say";
	readonly voice: string;
	readonly voiceId: string;
	readonly model: NamedModel;
	readonly text: string;
	readonly speed: number;
	/** Relative to the post's folder. */
	readonly file: string;
	readonly cached: boolean;
	readonly cost: ReturnType<typeof costOf>;
}

type Step = Piece | { readonly kind: "pause"; readonly seconds: number };

const PieceRow = Schema.Struct({
	voice: Schema.String,
	model: Schema.String,
	characters: Schema.Int,
	/** The units it's billed in: characters, or UTF-8 bytes for Fish. */
	units: Schema.Finite,
	estimateUsd: Schema.Finite,
	/** Its piece is here from an earlier run: it costs nothing. */
	cached: Schema.Boolean,
});

/** The script's spoken form, with its voice; a usage error when it has none or can't be read. */
const spokenOf = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const script = post.script;
	if (script === undefined) {
		return yield* fail(
			"not-found",
			`${post.slug} has no script to read.`,
			`Save one first: script set --post ${post.slug} --text <script>`,
		);
	}
	const text = yield* readText(
		join(postDir(ctx, post.slug), script.file),
		`Save the script again: script set --post ${post.slug}`,
	);
	// The file is what gets spoken, so it must be the text the user approved, not an edit since.
	if (hashOf(text) !== script.hash) {
		return yield* fail(
			"needs-approval",
			`${post.slug}'s script.md changed since it was saved, so it isn't the script the user approved; nothing was spent.`,
			`Save it with script set --post ${post.slug} --file <script.md>, then ask the user to approve it: ${typed(`script approve --post ${post.slug}`)}`,
			[
				agentStep(
					"script_set",
					{ post: post.slug, file: join(postDir(ctx, post.slug), script.file) },
					{ note: "script.md was edited by hand: save it as it is now" },
				),
				scriptApprovalStep(post.slug, "the user's decision, once it's saved"),
			],
		);
	}
	const read = spokenScript(text);
	if (Result.isFailure(read)) {
		return yield* fail(
			"usage",
			`The script can't be read aloud: ${read.failure}`,
			"Fix that tag with script set; the user approves it again.",
		);
	}
	const { voice } = read.success;
	if (voice === undefined) {
		return yield* fail(
			"usage",
			`${post.slug}'s script names no voice.`,
			"Put voice: <name> at its top, with a name from brand.json's voices (voice search, then voice add), and save it with script set.",
		);
	}
	return { ...read.success, voice };
});

/**
 * The step that saves the script again, when it was saved before voices were read: it names none
 * until then, so approving it would record none.
 */
const saveScriptFirst = (ctx: Context, post: Post): NextStep | undefined =>
	post.script === undefined || post.script.spoken !== undefined
		? undefined
		: agentStep(
				"script_set",
				{ post: post.slug, file: join(postDir(ctx, post.slug), post.script.file) },
				{ note: "saves the script as it is, so the approval records its voices" },
			);

/**
 * Each voice the script names, from the library, checked: there, spoken by this provider, in the
 * script's language, and as the user approved it.
 */
const voicesFor = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	maker: Maker,
	names: ReadonlyArray<string>,
	language: string | undefined,
) {
	const library = ctx.brand.voices ?? {};
	const found = new Map<string, LibraryVoice>();
	for (const name of names) {
		const voice = library[name];
		if (voice === undefined) {
			return yield* fail(
				"usage",
				`The script names the voice ${name}, which brand.json's voices don't have.`,
				`Find one with voice search, then save it as ${name} with voice add.`,
				[
					agentStep("voice_search", language === undefined ? {} : { language }, {
						note: `voices the user can listen to and choose ${name} from`,
					}),
					agentStep(
						"voice_add",
						{
							name,
							voiceId: "<voiceId>",
							languages: language ?? "<languages>",
							...(ctx.brandProfile === undefined ? {} : { brand: ctx.brandProfile.name }),
						},
						{
							note: `the voice the user chose, with its owner when voice search lists one${
								ctx.brandProfile === undefined
									? "; then, over MCP, the user restarts the MCP server or the app that runs it, since it reads brand.json only when it starts"
									: ""
							}`,
						},
					),
				],
			);
		}
		if (voice.provider !== maker.provider) {
			return yield* fail(
				"usage",
				`${name} is a ${voice.provider} voice, and the voice provider in use is ${maker.provider}.`,
				`Set voice.provider to ${voice.provider} in config.json, or use a ${maker.provider} voice.`,
			);
		}
		const spokenIn = language ?? (voice.languages.length === 1 ? voice.languages[0] : undefined);
		if (spokenIn === undefined) {
			return yield* fail(
				"usage",
				`${name} speaks ${voice.languages.join(", ")}, and the script doesn't say which language it's in.`,
				"Put language: <code> at its top, e.g. language: ca, and save it with script set.",
			);
		}
		if (!voice.languages.includes(spokenIn)) {
			return yield* fail(
				"usage",
				`${name} doesn't list ${spokenIn}, the script's language; it speaks ${voice.languages.join(", ")}.`,
				`Use a voice that speaks ${spokenIn} (voice search --language ${spokenIn}).`,
			);
		}
		if (voiceChanged(post, name, voice)) {
			const again = yield* askToApproveAgain(ctx, post, "listen to it", ONCE_PRICED);
			const saveFirst = saveScriptFirst(ctx, post);
			return yield* fail(
				"needs-approval",
				`The voice ${name} isn't the one the user approved with the script, so nothing was spent.`,
				saveFirst === undefined
					? again.fix
					: `Save the script again first (${saveFirst.cli}). ${again.fix}`,
				[...(saveFirst === undefined ? [] : [saveFirst]), ...again.nextSteps],
			);
		}
		found.set(name, voice);
	}
	return found;
});

/**
 * Every request and pause the voice-over takes, priced, and whether each piece is here already. It
 * checks the approval first and is the only planner here, so nothing unapproved can be paid for.
 */
const planApproved = Effect.fnUntraced(function* (ctx: Context, post: Post, maker: Maker) {
	yield* checkScriptApproved(post, "audio voice");
	const spoken = yield* spokenOf(ctx, post);
	const voices = yield* voicesFor(ctx, post, maker, voicesOf(spoken), spoken.language);
	const models = new Map<string, NamedModel>();
	for (const [name, voice] of voices)
		models.set(name, yield* chooseModel(ctx, maker, "voice", voice.model));
	const modelOf = (name: string) => models.get(name) as NamedModel;
	// A voice model always has its limits (models.ts checks it); the fallback only satisfies the type.
	const segments = segmentsOf(spoken, (name) => modelOf(name).voice?.maxChars ?? 1000);
	const dir = postDir(ctx, post.slug);
	// The same words in the same voice share one piece: it's paid for once, the first time.
	const planned = new Set<string>();
	const plannedBefore = (file: string): boolean => {
		const before = planned.has(file);
		planned.add(file);
		return before;
	};
	const steps = segments.map((segment: SegmentOrPause): Step => {
		if (segment.kind === "pause") return segment;
		const model = modelOf(segment.voice);
		const voiceId = (voices.get(segment.voice) as LibraryVoice).voiceId;
		const file = join(
			PARTS_DIR,
			`${hashOf("voice", maker.provider, model.name, voiceId, segment.text, segment.speed).slice(0, 16)}.mp3`,
		);
		return {
			...segment,
			voiceId,
			model,
			file,
			cached: plannedBefore(file) || existsSync(join(dir, file)),
			cost: costOf(model, voiceAmount(model, segment.text)),
		};
	});
	return { spoken, steps };
});

/** The voice-over's attempt id: the same pieces and pauses make the same file. */
const voiceIdOf = (steps: ReadonlyArray<Step>): string =>
	hashOf(
		"voice-over",
		...steps.map((step) => (step.kind === "pause" ? `pause ${step.seconds}` : step.file)),
	).slice(0, 12);

const piecesOf = (steps: ReadonlyArray<Step>): ReadonlyArray<Piece> =>
	steps.flatMap((step) => (step.kind === "say" ? [step] : []));

/** Reserves, speaks and keeps each piece not here yet, one request at a time in the provider's slot. */
const speakMissing = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	steps: ReadonlyArray<Step>,
) {
	const dir = postDir(ctx, slug);
	yield* ensureDir(join(dir, PARTS_DIR));
	for (const piece of piecesOf(steps).filter((piece) => !piece.cached)) {
		// The same words in the same voice twice share one piece, made by the first.
		if (existsSync(join(dir, piece.file))) continue;
		const bytes = yield* withRequestSlot(
			ctx,
			maker.provider,
			"audio voice",
			slug,
			paidCall(
				ctx,
				{ ...piece.cost, post: slug, note: `voice, ${piece.voice}` },
				maker.speak(piece.model, { voiceId: piece.voiceId, text: piece.text, speed: piece.speed }),
			),
		);
		yield* writeFileAtomic(join(dir, piece.file), bytes);
		ctx.log(`voice: ${piece.voice} said ${[...piece.text].length} characters`);
	}
});

/** Joins the pieces and pauses into the voice-over and makes it the post's audio. */
const joinAndKeep = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	post: Post,
	steps: ReadonlyArray<Step>,
) {
	const dir = postDir(ctx, post.slug);
	const media = yield* MediaTools;
	const id = voiceIdOf(steps);
	const pieces = piecesOf(steps);
	// Not when this run paid for a piece: then the new take is the one to play.
	const isMade =
		pieces.every((piece) => piece.cached) &&
		post.audio?.attempt === id &&
		existsSync(join(dir, post.audio.file));
	if (isMade) return yield* markFromScript(ctx, post, "audio");
	const { file, hash, durationSec } = yield* keepAudio(dir, {
		kind: "voice",
		name: "the voice-over",
		make: (output) =>
			media.joinAudio({
				parts: steps.map((step) =>
					step.kind === "pause" ? { silenceSec: step.seconds } : { file: join(dir, step.file) },
				),
				output,
				lufs: VOICE.lufs,
			}),
		silent: cameBackSilent("The voice-over"),
	});
	const line: AttemptLine = {
		type: "attempt",
		id,
		at: ctx.now().toISOString(),
		job: "voice",
		source: "generated",
		provider: maker.provider,
		model: [...new Set(pieces.map((piece) => piece.model.name))].join(","),
		usd: roundUsd(pieces.reduce((sum, piece) => sum + piece.cost.usd, 0)),
		file,
		hash,
		inputHash: id,
		...(post.script === undefined ? {} : { script: post.script.hash }),
	};
	return yield* recordPostAttempt(ctx, post.slug, "audio voice", line, (current) => ({
		...current,
		audio: {
			file,
			hash,
			origin: "ai",
			kind: "speech",
			durationSec,
			source: "audio voice",
			attempt: id,
			...(current.script === undefined ? {} : { fromScript: current.script.hash }),
		},
	}));
});

/** Whether the post's audio is missing or an earlier voice-over: anything else is the user's. */
export const canHaveVoiceOver = ({ audio }: Post): boolean =>
	audio === undefined ||
	(audio.attempt !== undefined && audio.kind === "speech" && audio.origin === "ai");

/** Fails unless a voice-over may become the post's audio. */
const checkReplaceable = (post: Post): Effect.Effect<void, ShortsError> => {
	const { audio } = post;
	if (audio === undefined || canHaveVoiceOver(post)) return Effect.void;
	return Effect.fail(
		fail(
			"conflict",
			`${post.slug} has audio of its own (${audio.source}), so no voice-over was made.`,
			audio.kind === "music"
				? `For music under a voice-over, make the voice-over in a post without audio, then audio music --post <slug> --under.`
				: "A post with its own audio needs no voice-over.",
		),
	);
};

const rowsOf = (steps: ReadonlyArray<Step>) =>
	piecesOf(steps).map((piece) => ({
		voice: piece.voice,
		model: piece.model.name,
		characters: [...piece.text].length,
		units: piece.cost.units,
		estimateUsd: piece.cached ? 0 : roundUsd(piece.cost.usd),
		cached: piece.cached,
	}));

const estimateOf = (steps: ReadonlyArray<Step>): number =>
	roundUsd(rowsOf(steps).reduce((sum, row) => sum + row.estimateUsd, 0));

/**
 * What reading the post's script aloud costs, whether or not the user approved it, the keys it
 * needs, and whether it gives the voice-over the post has already, as when only its music: line
 * changed.
 */
export const voicePrice = Effect.fn("voicePrice")(function* (ctx: Context, post: Post) {
	yield* checkReplaceable(post);
	const maker = yield* VoiceMaker;
	const { plan } = yield* planBeforeApproval(ctx, post, PRICE_ONLY, (post) =>
		planApproved(ctx, post, maker),
	);
	const usd = estimateOf(plan.steps);
	return {
		usd,
		keys: usd > 0 ? maker.keys : [],
		isCurrentAudio: usd === 0 && voiceIdOf(plan.steps) === post.audio?.attempt,
	};
});

export const audioVoice = defineOperation({
	name: "audio_voice",
	description:
		"Read the script aloud as the post's audio: each line in its voice from brand.json (voice: at the top, [voice: name] on a line), faster on hooks and slower on vulnerable lines ([moment: …]), with its pauses ([pause 0.6]) and emotion tags. Pieces already made are reused at no cost. Warns (lengthWarnings) when the voice-over, or on a dry run the script's estimated length, runs past a platform's limit. Then transcribe it with audio transcribe. Spends money, once the user approved the script: try dryRun first, which gives the price before that too.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		pieces: Schema.Array(PieceRow),
		pauses: Schema.Int,
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		budget: Schema.optionalKey(Budget),
		file: Schema.optionalKey(Schema.String),
		durationSec: Schema.optionalKey(Schema.Finite),
		...LengthWarningsField,
		...WaitsForField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	pricesBeforeApproval: true,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("audio_voice")(function* (input, ctx, mode: RunMode) {
		const maker = yield* VoiceMaker;
		// Read outside the lock for early refusals and the dry run; the paid run reads it again under it.
		const first = yield* readPost(ctx, input.post);
		yield* refuseArchived(first, "audio voice");
		yield* checkReplaceable(first);
		const summary = (steps: ReadonlyArray<Step>) => ({
			pieces: rowsOf(steps),
			pauses: steps.filter((step) => step.kind === "pause").length,
			estimateUsd: estimateOf(steps),
		});

		if (mode.dryRun) {
			const { plan, refused } = yield* planBeforeApproval(ctx, first, mode, (post) =>
				planApproved(ctx, post, maker),
			);
			const { spoken, steps } = plan;
			const planned = summary(steps);
			const budget = yield* budgetFor(
				ctx,
				{ post: first.slug, usd: planned.estimateUsd },
				{ plannedUsd: mode.plannedUsd, keys: planned.estimateUsd > 0 ? maker.keys : [] },
			);
			const realRun = agentStep(
				"audio_voice",
				{ post: first.slug },
				planned.estimateUsd > 0
					? { yes: true, note: "once the user has seen the estimate" }
					: { note: "it spends nothing" },
			);
			return {
				...planned,
				dryRun: true,
				budget,
				// Before anything is spoken, the script's words are the only measure of its length.
				...lengthWarningsOf(
					first,
					spokenSeconds(spoken),
					refused === undefined ? shortenApprovedScript(first.slug) : shortenScript(first.slug),
					{ estimated: true },
				),
				...(refused === undefined
					? nextAfterDryRun(budget, realRun)
					: yield* waitForApproval(ctx, first, budget, refused)),
			};
		}

		// One paid run at a time per post, as for images: two would pay for the same pieces.
		const { post, steps } = yield* withImagesLock(
			ctx,
			input.post,
			"audio voice",
			Effect.gen(function* () {
				const current = yield* readPost(ctx, input.post);
				yield* checkReplaceable(current);
				const { steps } = yield* planApproved(ctx, current, maker);
				yield* checkCanPay(ctx, maker.keys, summary(steps).estimateUsd > 0, mode);
				yield* speakMissing(ctx, maker, input.post, steps);
				return { post: yield* joinAndKeep(ctx, maker, current, steps), steps };
			}),
		);
		return {
			...summary(steps),
			dryRun: false,
			...(post.audio === undefined
				? {}
				: {
						file: join(postDir(ctx, post.slug), post.audio.file),
						durationSec: post.audio.durationSec,
						...audioLengthWarnings(post),
					}),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) => {
		const paid = o.pieces.filter((piece) => !piece.cached).length;
		const head = o.dryRun
			? `Would speak ${paid} of ${o.pieces.length} pieces (~${usd(o.estimateUsd)}), with ${o.pauses} pause${o.pauses === 1 ? "" : "s"}.`
			: `Made the voice-over: ${o.file} (${o.durationSec?.toFixed(1)} s, ${paid} pieces spoken, ~${usd(o.estimateUsd)}).`;
		const voices = [...new Set(o.pieces.map((piece) => `${piece.voice} (${piece.model})`))].join(
			", ",
		);
		const budget = o.budget === undefined ? "" : `\n${budgetLine(o.budget)}`;
		const warnings = lengthWarningLines(o.lengthWarnings).map((line) => `\n${line}`);
		return `${head}\n  Voices: ${voices}${budget}${warnings.join("")}${waitsForLine(o.waitsFor)}\nNext: ${o.next}`;
	},
});
