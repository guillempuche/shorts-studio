// `post history`: every attempt at each beat's image and AI clip, with what made it, what it cost
// and what the user thought of it, so the user and the agent can compare them before the user
// picks one.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { NextStep, parseBeatList, typed } from "@shorts-studio/kernel";
import type { Beat, Context, HistoryLine, Post } from "@shorts-studio/manifest";
import {
	AttemptJob,
	type AttemptLine,
	attemptsOf,
	decisionStep,
	defineOperation,
	imagesToJudge,
	isLook,
	offersOf,
	openingPrompt,
	p,
	pageFirst,
	postDir,
	readHistory,
	readPost,
	unknownKeysOf,
	verdictsOf,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { usd } from "../money.ts";
import { NextFields, nextOf } from "./post.ts";

const Attempt = Schema.Struct({
	id: Schema.String,
	job: AttemptJob,
	at: Schema.String,
	source: Schema.Literals(["generated", "imported"]),
	provider: Schema.String,
	model: Schema.String,
	seed: Schema.optionalKey(Schema.Int),
	prompt: Schema.optionalKey(Schema.String),
	/** The world it was made in. */
	world: Schema.optionalKey(Schema.String),
	/** The styles added to its prompt: its world's, then the brand's. */
	style: Schema.optionalKey(Schema.String),
	/** What its world asked it to leave out, when its model was sent the list. */
	avoid: Schema.optionalKey(Schema.Array(Schema.String)),
	/** What it cost; unknown for an image made before history was kept. */
	usd: Schema.optionalKey(Schema.Finite),
	/** Made in an app the user's own plan pays for, such as Midjourney, so it has no cost here. */
	billed: Schema.optionalKey(Schema.Literal("subscription")),
	experiment: Schema.optionalKey(Schema.String),
	/** Made by `image generate --try`. */
	tried: Schema.Boolean,
	/** A look `world offer` drew or showed for the opening, in this world. */
	offeredIn: Schema.optionalKey(Schema.String),
	/** World pick takes it now: the last look shown in its world, with its picture still there. */
	onOffer: Schema.Boolean,
	/** Copied at no cost by `post fork` from this post. */
	from: Schema.optionalKey(Schema.String),
	/** Made before history was kept. */
	before: Schema.Boolean,
	/** Flagged by the provider's safety checker, so it wasn't put on the beat. */
	flagged: Schema.Boolean,
	/** The user's latest verdict on it, if any. */
	verdict: Schema.optionalKey(Schema.Literals(["kept", "rejected"])),
	reason: Schema.optionalKey(Schema.String),
	/** It's the beat's image, or AI clip, now. */
	current: Schema.Boolean,
	/** Absolute path to its image, or its clip's video as it came. */
	file: Schema.String,
	/** Its file is still there to pick; `post archive` removes the files of the ones not kept. */
	fileThere: Schema.Boolean,
});

const costOf = (attempt: typeof Attempt.Type): string =>
	attempt.usd !== undefined
		? usd(attempt.usd)
		: attempt.billed === "subscription"
			? "billed by your own plan"
			: "cost unknown";

const BeatAttempts = Schema.Struct({
	beat: Schema.Int,
	/** The beat is in the post's plan as it is now; attempts from an earlier plan keep its numbers. */
	inPlan: Schema.Boolean,
	prompt: Schema.optionalKey(Schema.String),
	attempts: Schema.Array(Attempt),
	/** The beat's image when it was made before history was kept and hasn't been replaced since. */
	earlier: Schema.optionalKey(Schema.Struct({ file: Schema.String, model: Schema.String })),
});

/**
 * How the user picks another of the attempts shown. The review page lists the looks on offer and
 * the images nobody judged; an AI clip, a voice-over, music or an image judged before is picked
 * only in the terminal.
 */
const pickStepsOf = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
	shown: {
		readonly beats: ReadonlyArray<typeof BeatAttempts.Type>;
		readonly audio: ReadonlyArray<typeof Attempt.Type>;
	},
) {
	// An archived post takes no pick, and unknown keys in post.json stop every command on a post.
	if (post.archivedAt !== undefined || unknownKeysOf(post).length > 0) return [];

	const attempts = [...shown.beats.flatMap((beat) => beat.attempts), ...shown.audio];
	const idsOnPage = new Set(
		(post.beats?.items ?? []).flatMap(imagesToJudge(post, lines)).map(({ id }) => id),
	);
	const pick = `attempt pick --post ${post.slug} --attempt <id>` as const;
	const lookSteps = attempts.some(({ onOffer }) => onOffer)
		? [decisionStep(`world pick --post ${post.slug} --name <world>`)]
		: [];
	if (attempts.some(({ id }) => idsOnPage.has(id))) {
		return yield* pageFirst(ctx, post, [...lookSteps, decisionStep(pick)]);
	}

	const placedLookSteps = yield* pageFirst(ctx, post, lookSteps);
	const canPickAnother = attempts.some(
		({ current, fileThere, offeredIn }) => !current && fileThere && offeredIn === undefined,
	);
	return canPickAnother
		? [...placedLookSteps, decisionStep(pick, "the user's decision, in their own terminal")]
		: placedLookSteps;
});

export const postHistory = defineOperation({
	name: "post_history",
	description:
		"Show every attempt at each beat's image and AI clip, and at the post's voice-over and music: model, seed, prompt, world, style, avoid list, cost, experiment, the user's verdict, and which is current. The user picks another as pickSteps say: on the review page, or with attempt pick, or world pick for a look offered for the opening (onOffer: the last shown in its world).",
	params: {
		post: p.string("Post slug"),
		beat: p.optional(p.string("Only these beats, comma-separated (e.g. 0,3)")),
	},
	output: Schema.Struct({
		slug: Schema.String,
		beats: Schema.Array(BeatAttempts),
		/** Every voice-over and music track the post was given, which belong to no beat. */
		audio: Schema.Array(Attempt),
		/** How the user picks another attempt: on the review page first, while it lists one. */
		pickSteps: Schema.Array(NextStep),
		/** The command the user runs to make an attempt the beat's image again. */
		pick: Schema.String,
		/** The command the user runs to pick a look that's `onOffer`, when any listed is. */
		pickLook: Schema.optionalKey(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("post_history")(function* (input, ctx) {
		const only = yield* parseBeatList(input.beat);
		const post = yield* readPost(ctx, input.post);
		const lines = yield* readHistory(ctx, input.post);
		const verdicts = verdictsOf(lines);
		const dir = postDir(ctx, input.post);
		const planned = post.beats?.items ?? [];
		const pickedAsLook = isLook(post, lines);
		const onOffer = new Set(offersOf(lines, openingPrompt(post)).map(({ id }) => id));

		const viewOf = (attempt: AttemptLine, beat: Beat | undefined) => {
			const verdict = verdicts.get(attempt.id);
			const file = join(dir, attempt.file);
			const fileThere = existsSync(file);
			return {
				id: attempt.id,
				job: attempt.job,
				at: attempt.at,
				source: attempt.source,
				provider: attempt.provider,
				model: attempt.model,
				...(attempt.seed === undefined ? {} : { seed: attempt.seed }),
				...(attempt.prompt === undefined ? {} : { prompt: attempt.prompt }),
				...(attempt.world === undefined ? {} : { world: attempt.world }),
				...(attempt.style === undefined ? {} : { style: attempt.style }),
				...(attempt.avoid === undefined ? {} : { avoid: attempt.avoid }),
				...(attempt.usd === undefined ? {} : { usd: attempt.usd }),
				...(attempt.billed === undefined ? {} : { billed: attempt.billed }),
				...(attempt.experiment === undefined ? {} : { experiment: attempt.experiment }),
				tried: attempt.tried === true,
				...(pickedAsLook(attempt) ? { offeredIn: attempt.world ?? "" } : {}),
				onOffer: fileThere && onOffer.has(attempt.id),
				...(attempt.from === undefined ? {} : { from: attempt.from }),
				before: attempt.before === true,
				flagged: attempt.flagged === true,
				...(verdict === undefined ? {} : { verdict: verdict.verdict }),
				...(verdict?.reason === undefined ? {} : { reason: verdict.reason }),
				current:
					beat?.image?.attempt === attempt.id ||
					beat?.clip?.ai?.attempt === attempt.id ||
					post.audio?.attempt === attempt.id ||
					post.music?.attempt === attempt.id,
				file,
				fileThere,
			};
		};

		const made = attemptsOf(lines);
		const indexes = [
			...new Set([...planned.map((b) => b.index), ...made.flatMap((a) => a.beat ?? [])]),
		]
			.filter((index) => only.length === 0 || only.includes(index))
			.sort((a, b) => a - b);
		const beats = indexes.map((index) => {
			const beat = planned.find((b) => b.index === index);
			const image = beat?.image;
			return {
				beat: index,
				inPlan: beat !== undefined,
				...(beat?.prompt === undefined ? {} : { prompt: beat.prompt }),
				attempts: made.filter((a) => a.beat === index).map((a) => viewOf(a, beat)),
				...(image === undefined || image.attempt !== undefined
					? {}
					: { earlier: { file: join(dir, image.file), model: image.model } }),
			};
		});
		// Asked for some beats, it shows only theirs.
		const audio =
			only.length > 0
				? []
				: made.filter((a) => a.beat === undefined).map((a) => viewOf(a, undefined));
		return {
			slug: post.slug,
			beats,
			audio,
			pickSteps: yield* pickStepsOf(ctx, post, lines, { beats, audio }),
			pick: typed(`attempt pick --post ${post.slug} --attempt <id>`),
			...(beats.some((beat) => beat.attempts.some((attempt) => attempt.onOffer))
				? { pickLook: typed(`world pick --post ${post.slug} --name <world>`) }
				: {}),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) => {
		const audio = o.audio.map(
			(a) =>
				`  ${a.current ? "*" : " "} ${a.id}  ${a.job} ${a.model}${a.usd === undefined ? "" : `  ${usd(a.usd)}`}${a.verdict === undefined ? "" : `  ${a.verdict}`}${a.fileThere ? "" : "  (file removed)"}`,
		);
		const lines = o.beats.flatMap((beat) => [
			`beat ${beat.beat}${beat.inPlan ? "" : " (an earlier plan)"}${beat.prompt === undefined ? "" : `: ${beat.prompt}`}`,
			...(beat.earlier === undefined
				? []
				: [`  * from before history  ${beat.earlier.model}  ${beat.earlier.file}`]),
			...beat.attempts.map((a) =>
				[
					`  ${a.current ? "*" : " "} ${a.id}  ${a.job === "clip" ? "clip " : ""}${a.model}`,
					a.seed === undefined ? "" : ` seed ${a.seed}`,
					`  ${costOf(a)}`,
					a.onOffer
						? `  look on offer in ${a.world}`
						: a.offeredIn !== undefined
							? `  look offered in ${a.offeredIn}, no longer on offer`
							: a.tried
								? "  tried"
								: "",
					a.from === undefined ? "" : `  copied from ${a.from}`,
					a.flagged ? "  flagged" : "",
					a.experiment === undefined ? "" : `  [${a.experiment}]`,
					a.verdict === undefined
						? ""
						: `  ${a.verdict}${a.reason === undefined ? "" : `: ${a.reason}`}`,
					a.fileThere ? "" : "  (file removed)",
				].join(""),
			),
			...(beat.attempts.length === 0 && beat.earlier === undefined ? ["  no attempts yet"] : []),
		]);
		return [
			...(audio.length === 0 ? [] : ["voice-over and music", ...audio]),
			...(lines.length === 0 ? ["No beats yet."] : lines),
			`* is what the post shows and plays now. To use another, the user runs: ${o.pick}${o.pickLook === undefined ? "" : `; for a look on offer, ${o.pickLook}`}`,
			`Next: ${o.next}`,
		].join("\n");
	},
});
