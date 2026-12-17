// Beats: the stretches of audio that each get one image.
//
// `beat plan` cuts them at the transcript's word times, or on an even grid for music.
// `beat set` is how the agent writes each beat's image prompt, one beat at a time or all at
// once from a JSON file. The file is checked before anything is saved.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { planBeats, planByMoment, sectionsOf } from "@shorts-studio/domain/beats";
import { carryClips, type DroppedClip } from "@shorts-studio/domain/clip";
import { closest } from "@shorts-studio/domain/closest";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { Moment, MotionType } from "@shorts-studio/domain/manifest/numbers";
import { modeOf } from "@shorts-studio/domain/mode";
import { beatWords } from "@shorts-studio/domain/plain-words";
import { type Beat, mapBeats, type Post, type Word } from "@shorts-studio/domain/post";
import { promptWarnings } from "@shorts-studio/domain/prompt-checks";
import { beatsOnRhythm } from "@shorts-studio/domain/rhythm";
import { motionOf } from "@shorts-studio/domain/story/numbers";
import { Effect, Schema, Struct } from "effect";
import { RhythmFinder } from "../audio/ports.ts";
import { readCharacters } from "../characters.ts";
import type { Context } from "../context.ts";
import { readText } from "../files.ts";
import { avoidRouteOf } from "../image-look.ts";
import { ImageMaker } from "../images/ports.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { freshnessOf } from "../manifest/freshness.ts";
import { modelNameFor, modelsFor } from "../models.ts";
import { closedStruct, defineOperation, p } from "../operation.ts";
import {
	postDir,
	readPost,
	refuseArchived,
	TRANSCRIPT_FILE,
	unknownKeysOf,
	updatePost,
	withImagesLock,
} from "../post-store.ts";
import { agentStep, BEAT_ITEM } from "../steps.ts";
import { planInputHash, recutInputHash } from "../story/freshness.ts";
import { knownWorld } from "../worlds.ts";
import { readTranscript } from "./audio.ts";
import { clipRequestHeld } from "./clip.ts";
import { fetchSavedFix } from "./image-requests.ts";
import { NextFields, nextOf } from "./post.ts";

/** The words to cut beats from: none for music, or before there's a transcript. */
const readWords = (ctx: Context, post: Post): Effect.Effect<ReadonlyArray<Word>, ShortsError> =>
	post.audio?.kind === "music" || !existsSync(join(postDir(ctx, post.slug), TRANSCRIPT_FILE))
		? Effect.succeed([])
		: Effect.map(readTranscript(ctx, post.slug), (transcript) => transcript.words);

/** Music's beats cut on its rhythm, or undefined when no detector is installed or none is steady. */
const musicBeats = (ctx: Context, post: Post) =>
	RhythmFinder.use((finder) =>
		finder
			.beats(join(postDir(ctx, post.slug), post.audio?.file ?? ""))
			.pipe(
				Effect.map((times) =>
					times === undefined ? undefined : beatsOnRhythm(times, post.audio?.durationSec ?? 0),
				),
			),
	);

/** Refuses to drop clips without `--force`, naming them; their working copies stay. */
const refuseDroppingClips = (
	dropped: ReadonlyArray<DroppedClip>,
	again: string,
): Effect.Effect<void, ShortsError> => {
	if (dropped.length === 0) return Effect.void;
	const one = dropped.length === 1;
	return Effect.fail(
		fail(
			"stale",
			`Cutting the beats again drops the ${one ? "clip" : "clips"} of ${one ? "beat" : "beats"} ${dropped.map((d) => d.beat).join(", ")}: no new beat starts where ${one ? "it" : "they"} did.`,
			`Run ${again} --force; ${one ? "its working copy stays" : "their working copies stay"} in clips/, so clip import puts ${one ? "it" : "them"} back on the beats you choose.`,
		),
	);
};

/**
 * Saves a new plan, whose beats start afresh, keeping each clip on the new beat that starts where
 * its old one did. A clip with no such beat is dropped only with `force`. A saved request would be
 * lost with its paid image, so it waits out a running image generate and refuses while a beat
 * still has one. The clips are read under post.json's lock, so one imported meanwhile counts too.
 */
const replaceBeats = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	beats: NonNullable<Post["beats"]>,
	options: { readonly force: boolean; readonly again: string },
) {
	// Set inside the update, which sees the clips under post.json's lock but returns only the post.
	let dropped: ReadonlyArray<DroppedClip> = [];
	const post = yield* withImagesLock(
		ctx,
		slug,
		"beat plan",
		updatePost(ctx, slug, "beat plan", (current) => {
			const before = current.beats?.items ?? [];
			const animating = before.find((b) => b.clipRequest !== undefined);
			if (animating !== undefined) {
				return Effect.fail(clipRequestHeld(slug, animating, "beat plan"));
			}
			const waiting = before.filter((b) => b.pending !== undefined);
			if (waiting.length > 0) {
				const one = waiting.length === 1;
				const fetch = fetchSavedFix(ctx, current, waiting);
				return Effect.fail(
					fail(
						"conflict",
						`${one ? "Beat" : "Beats"} ${waiting.map((b) => b.index).join(", ")} ${one ? "has a request" : "have requests"} already paid for and not fetched yet, so the beat plan was kept.`,
						`Run ${fetch.cli} first: it ${fetch.what}. Then plan again.`,
					),
				);
			}

			const carried = carryClips(before, beats.items);
			dropped = carried.dropped;
			return Effect.as(options.force ? Effect.void : refuseDroppingClips(dropped, options.again), {
				...current,
				beats: { ...beats, items: carried.items },
			});
		}),
	);
	return { post, dropped };
});

/** A new plan's result: its beats, and the clips it dropped, if any. */
const planned = <N>(post: Post, dropped: ReadonlyArray<DroppedClip>, next: N) => ({
	beats: (post.beats?.items ?? []).map(row),
	skipped: false,
	...(dropped.length > 0 ? { droppedClips: dropped } : {}),
	...next,
});

const BeatRow = Schema.Struct({
	index: Schema.Int,
	start: Schema.Finite,
	end: Schema.Finite,
	text: Schema.String,
	moment: Schema.optionalKey(Moment),
	motion: Schema.optionalKey(MotionType),
	prompt: Schema.optionalKey(Schema.String),
	characters: Schema.optionalKey(Schema.Array(Schema.String)),
	world: Schema.optionalKey(Schema.String),
	/** Drawn from the image of the beat before it. */
	continues: Schema.optionalKey(Schema.Literal(true)),
	/** The beat in plain words, for an agent to say to someone without film words. */
	words: Schema.Struct({
		moment: Schema.optionalKey(Schema.String),
		motion: Schema.String,
		continues: Schema.optionalKey(Schema.String),
	}),
});

export const beatPlan = defineOperation({
	name: "beat_plan",
	description:
		"Split the audio into beats of about 1.5–3 s, each to get one image. Speech is cut between words and at pauses; music is cut every few of its beats (with aubio), else on an even grid. With byMoment, re-cut the beats of each story moment to that moment's beat length (set the moments first with beat set). Planning again drops the existing prompts, and the clips of beats no new beat starts where they did, so it needs --force when it would drop either.",
	params: {
		post: p.string("Post slug"),
		byMoment: p.boolean("Re-cut the beats of each story moment to that moment's beat length"),
		force: p.boolean(
			"Replace an existing plan even though its prompts, or some clips, will be lost",
		),
	},
	output: Schema.Struct({
		beats: Schema.Array(BeatRow),
		skipped: Schema.Boolean,
		/** For music: whether the beats follow its rhythm, or an even grid (no aubio, or no steady beat). */
		rhythm: Schema.optionalKey(Schema.Literals(["music", "grid"])),
		/** Clips no new beat starts where they did; their working copies stay in clips/. */
		droppedClips: Schema.optionalKey(
			Schema.Array(Schema.Struct({ beat: Schema.Int, file: Schema.String })),
		),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("beat_plan")(function* (input, ctx) {
		const post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "beat plan");
		const inputHash = planInputHash(post);
		if (post.audio === undefined || inputHash === undefined) {
			const thisPost = { post: input.post };
			const step =
				post.audio === undefined
					? agentStep(
							"source_import",
							{ ...thisPost, file: "<audio-or-video>", origin: "mine", kind: "speech" },
							{ note: "origin: mine, others or ai; kind: speech or music" },
						)
					: agentStep("audio_transcribe", { ...thisPost, dryRun: true });
			return yield* fail(
				"not-found",
				`${input.post} needs ${post.audio === undefined ? "audio" : "a transcript"} before beats can be planned.`,
				post.audio === undefined
					? `Import the audio first: ${step.cli}. Set origin to mine, others or ai, and kind to speech or music.`
					: `Transcribe it first: ${step.cli}`,
				[step],
			);
		}
		// Words from other audio would cut beats in the wrong places, or past the audio's end.
		const fresh = yield* freshnessOf(ctx, post);
		if (fresh.transcript === "other-audio") {
			return yield* fail(
				"stale",
				`${input.post}'s transcript was made from other audio than the post has now, so beats can't be cut from it.`,
				`Transcribe the new audio first: audio transcribe --post ${input.post} --dry-run, then beat plan --post ${input.post}`,
			);
		}
		const existing = post.beats;
		const withPrompts = existing?.items.filter((b) => b.prompt !== undefined).length ?? 0;
		const cutFrom = post.audio.kind === "music" ? "earlier audio" : "an earlier transcript";
		if (input.byMoment) {
			if (existing === undefined || existing.items.every((b) => b.moment === undefined)) {
				return yield* fail(
					"not-found",
					`${input.post} has no story moments to re-cut by.`,
					existing === undefined
						? `Plan the beats first: beat plan --post ${input.post}. Then mark their moments with beat set --post ${input.post} --beats <beats>.`
						: `Mark the beats' story moments first: beat set --post ${input.post} --beats <beats>, each as ${BEAT_ITEM}.`,
					existing === undefined
						? [agentStep("beat_plan", { post: input.post })]
						: [
								agentStep(
									"beat_set",
									{ post: input.post, beats: "<beats>" },
									{ note: `a story moment for each beat, as ${BEAT_ITEM}` },
								),
							],
				);
			}
			// The moments mark time ranges of the old words, so a re-cut of them would mean nothing.
			if (fresh.beats === "stale") {
				return yield* fail(
					"stale",
					`${input.post}'s beats were cut from ${cutFrom}, so their story moments can't be re-cut.`,
					`Plan the beats again: beat plan --post ${input.post}${withPrompts > 0 ? " --force" : ""}, then mark the moments again.`,
				);
			}
			const sections = sectionsOf(existing.items);
			const recutHash = recutInputHash(inputHash, existing.items);
			if (existing.inputHash === recutHash && !input.force) {
				return { beats: existing.items.map(row), skipped: true, ...(yield* nextOf(ctx, post)) };
			}
			if (withPrompts > 0 && !input.force) {
				return yield* fail(
					"stale",
					`Re-cutting by moment drops the plan's ${withPrompts} prompt${withPrompts === 1 ? "" : "s"}.`,
					`Run beat plan --post ${input.post} --by-moment --force, then set the prompts again.`,
				);
			}
			const spans = planByMoment(yield* readWords(ctx, post), sections);
			const items = linkedFor(post, spans);
			const { post: updated, dropped } = yield* replaceBeats(
				ctx,
				input.post,
				{ inputHash: recutHash, sourceHash: inputHash, items },
				{ force: input.force, again: `beat plan --post ${input.post} --by-moment` },
			);
			return planned(updated, dropped, yield* nextOf(ctx, updated));
		}
		// A current plan stays, also when it was re-cut by moment: planning again would undo the re-cut.
		if (existing !== undefined && fresh.beats === "current" && !input.force) {
			return { beats: existing.items.map(row), skipped: true, ...(yield* nextOf(ctx, post)) };
		}
		if (withPrompts > 0 && !input.force) {
			return yield* fail(
				"stale",
				`${input.post}'s beats were cut from ${cutFrom}. Planning again drops their ${withPrompts} prompt${withPrompts === 1 ? "" : "s"}.`,
				`Run beat plan --post ${input.post} --force, then set the prompts again.`,
			);
		}
		const onRhythm = post.audio.kind === "music" ? yield* musicBeats(ctx, post) : undefined;
		const spans = onRhythm ?? planBeats(yield* readWords(ctx, post), post.audio.durationSec);
		const items = linkedFor(post, spans);
		const { post: updated, dropped } = yield* replaceBeats(
			ctx,
			input.post,
			{ inputHash, sourceHash: inputHash, items },
			{ force: input.force, again: `beat plan --post ${input.post}` },
		);
		return {
			...planned(updated, dropped, yield* nextOf(ctx, updated)),
			...(post.audio.kind === "music"
				? { rhythm: onRhythm === undefined ? ("grid" as const) : ("music" as const) }
				: {}),
		};
	}),
	render: (o) =>
		[
			o.skipped ? "Beat plan is up to date." : `Planned ${o.beats.length} beats.`,
			...(o.rhythm === "grid"
				? [
						"  Beats of equal length: no steady beat was found in the music (with aubio installed, its tracker looks for one).",
					]
				: o.rhythm === "music"
					? ["  Cut on the music's beat."]
					: []),
			...o.beats.map(
				(b) =>
					`  ${String(b.index).padStart(2)}  ${b.start.toFixed(2).padStart(6)}–${b.end.toFixed(2).padEnd(6)} ${(b.moment ?? "").padEnd(10)} ${b.text}`,
			),
			...(o.droppedClips ?? []).map(
				(d) => `  Dropped beat ${d.beat}'s clip; its working copy stays at ${d.file}.`,
			),
			`Next: ${o.next}`,
		].join("\n"),
});

/**
 * New beats as `beat plan` saves them. A storyteller's beats each carry on from the one before, so
 * a person with no film words gets one continuous story; in other modes, none does until set.
 */
const linkedFor = (post: Post, spans: ReadonlyArray<Beat>): ReadonlyArray<Beat> =>
	spans.map((span, i) =>
		modeOf(post) === "storyteller" && i > 0 ? { ...span, continues: true } : { ...span },
	);

const row = (beat: Beat): typeof BeatRow.Type => ({
	index: beat.index,
	start: beat.start,
	end: beat.end,
	text: beat.text,
	...(beat.moment !== undefined ? { moment: beat.moment } : {}),
	...(beat.motion !== undefined ? { motion: beat.motion } : {}),
	...(beat.prompt !== undefined ? { prompt: beat.prompt } : {}),
	...(beat.characters !== undefined ? { characters: beat.characters } : {}),
	...(beat.world !== undefined ? { world: beat.world } : {}),
	...(beat.continues === true ? { continues: true as const } : {}),
	words: beatWords({
		moment: beat.moment,
		motion: motionOf(beat.moment, beat.motion).type,
		clip: beat.clip !== undefined,
		continues: beat.continues,
	}),
});

const beatFields = {
	beat: Schema.Int,
	prompt: Schema.optionalKey(Schema.String),
	moment: Schema.optionalKey(Moment),
	motion: Schema.optionalKey(MotionType),
	/** The characters the beat shows; `[]` names none. */
	characters: Schema.optionalKey(Schema.Array(Schema.String)),
	/** The beat's own world, in place of the post's; `""` goes back to the post's. */
	world: Schema.optionalKey(Schema.String),
	/** Whether the beat is drawn from the image of the beat before it; never the first beat. */
	continues: Schema.optionalKey(Schema.Boolean),
};
type BeatPatch = Schema.Struct.Type<typeof beatFields>;
/**
 * The beats' settings, as `--beats` and `--from` take them; a field a beat doesn't have fails.
 * Typed as plain patches: the closed struct's type adds a `never` index signature, which no
 * object built here would fit.
 */
const BeatList: Schema.Codec<ReadonlyArray<BeatPatch>, unknown> = Schema.Array(
	closedStruct(beatFields, "A beat's settings"),
);
const BeatPatches = Schema.Union([BeatList, closedStruct({ beats: BeatList }, "A beats file")]);

const FORMS = `Pass the beats inline with --beats '${BEAT_ITEM}', a JSON file with --from <beats.json>, or one beat with --beat <n> and --prompt, --moment or --motion.`;

const decodeBeatPatches = Schema.decodeUnknownEffect(Schema.fromJsonString(BeatPatches), {
	errors: "all",
});

const readPatches = Effect.fn("readPatches")(function* (
	path: string,
): Effect.fn.Return<ReadonlyArray<BeatPatch>, ShortsError> {
	const file = yield* inputFile(
		path,
		`Write the beats to a JSON file first, or pass them inline with --beats.`,
	);
	const text = yield* readText(file, "Write the beats to a JSON file first.");
	const parsed = yield* decodeBeatPatches(text).pipe(
		Effect.mapError((error) =>
			fail(
				"usage",
				`${file} isn't a list of beat settings:\n${error.message}`,
				`Use ${BEAT_ITEM} or {"beats": [...]}.`,
			),
		),
	);
	return "beats" in parsed ? parsed.beats : parsed;
});

type BeatSetInput = {
	readonly beats: ReadonlyArray<BeatPatch> | undefined;
	readonly from: string | undefined;
	readonly beat: number | undefined;
	readonly prompt: string | undefined;
	readonly moment: BeatPatch["moment"];
	readonly motion: BeatPatch["motion"];
	/** `--characters a,b` for `--beat`; empty names none. */
	readonly characters: string | undefined;
	/** `--world <name>` for `--beat`; empty goes back to the post's world. */
	readonly world: string | undefined;
	readonly continues: boolean | undefined;
};

/** `--characters maria,leo` as a list; an empty value names none, which clears them. */
const charactersAsked = (characters: string): ReadonlyArray<string> =>
	characters
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name !== "");

/** The settings to save, from exactly one of the three forms. */
const patchesOf = (input: BeatSetInput): Effect.Effect<ReadonlyArray<BeatPatch>, ShortsError> => {
	const anySetting =
		input.prompt !== undefined ||
		input.moment !== undefined ||
		input.motion !== undefined ||
		input.characters !== undefined ||
		input.world !== undefined ||
		input.continues !== undefined;
	const singleBeat = input.beat !== undefined || anySetting;
	const formsGiven = [input.beats !== undefined, input.from !== undefined, singleBeat].filter(
		Boolean,
	);
	if (formsGiven.length === 0) return Effect.fail(fail("usage", "Nothing to set.", FORMS));
	if (formsGiven.length > 1) {
		return Effect.fail(
			fail("usage", "--beats, --from and --beat each set beats; pass only one of them.", FORMS),
		);
	}
	if (input.beats !== undefined) return Effect.succeed(input.beats);
	if (input.from !== undefined) return readPatches(input.from);
	if (input.beat === undefined || !anySetting) {
		return Effect.fail(
			fail(
				"usage",
				input.beat === undefined ? "No beat given." : `Nothing to set on beat ${input.beat}.`,
				FORMS,
			),
		);
	}
	return Effect.succeed([
		{
			beat: input.beat,
			...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
			...(input.moment !== undefined ? { moment: input.moment } : {}),
			...(input.motion !== undefined ? { motion: input.motion } : {}),
			...(input.characters !== undefined ? { characters: charactersAsked(input.characters) } : {}),
			...(input.world !== undefined ? { world: input.world.trim() } : {}),
			...(input.continues !== undefined ? { continues: input.continues } : {}),
		},
	]);
};

/**
 * Refuses settings that can't be right before anything is saved: a blank prompt would count as
 * written, and a beat named twice would keep only its last settings.
 */
const checkPatches = (
	patches: ReadonlyArray<BeatPatch>,
): Effect.Effect<ReadonlyArray<BeatPatch>, ShortsError> => {
	if (patches.length === 0) {
		return Effect.fail(fail("usage", "The list of beats is empty.", FORMS));
	}
	const bare = patches.filter(
		(patch) =>
			patch.prompt === undefined &&
			patch.moment === undefined &&
			patch.motion === undefined &&
			patch.characters === undefined &&
			patch.world === undefined &&
			patch.continues === undefined,
	);
	if (bare.length > 0) {
		return Effect.fail(
			fail(
				"usage",
				`Nothing to set on beat ${bare.map((patch) => patch.beat).join(", ")}.`,
				"Give each beat a prompt, a moment, a motion, its characters, a world or whether it continues.",
			),
		);
	}
	const first = patches.filter((patch) => patch.beat === 0 && patch.continues === true);
	if (first.length > 0) {
		return Effect.fail(
			fail(
				"usage",
				"Beat 0 has no beat before it to continue from, so nothing was saved.",
				"Set continues on a later beat: it's drawn from the image of the beat before it.",
			),
		);
	}
	const blank = patches.filter((patch) => patch.prompt?.trim() === "").map((patch) => patch.beat);
	if (blank.length > 0) {
		return Effect.fail(
			fail(
				"usage",
				`The prompt for beat ${blank.join(", ")} is empty.`,
				"Give each beat a prompt that describes its image, or leave prompt out to keep the one it has.",
			),
		);
	}
	const seen = new Set<number>();
	const twice = new Set<number>();
	for (const { beat } of patches) (seen.has(beat) ? twice : seen).add(beat);
	if (twice.size > 0) {
		return Effect.fail(
			fail(
				"usage",
				`Beat ${[...twice].join(", ")} is named more than once.`,
				"Name each beat once, with all its settings in one item.",
			),
		);
	}
	return Effect.succeed(patches);
};

/**
 * Refuses, before anything is saved, a character with no pictures, naming the closest one that
 * has some: a typo would otherwise send no pictures at all.
 */
const checkCharacters = Effect.fn("checkCharacters")(function* (
	ctx: Context,
	patches: ReadonlyArray<BeatPatch>,
) {
	const named = [...new Set(patches.flatMap((patch) => patch.characters ?? []))];
	if (named.length === 0) return;
	// Traits alone give a model nothing to keep: a beat names only characters with pictures.
	const known = (yield* readCharacters(ctx))
		.filter((character) => character.pictures.length > 0)
		.map((character) => character.name);
	const unknown = named.filter((name) => !known.includes(name));
	const firstUnknown = unknown[0];
	if (firstUnknown === undefined) return;
	const suggestion = closest(firstUnknown, known);
	return yield* fail(
		"usage",
		`No character ${unknown.map((name) => `"${name}"`).join(", ")} has pictures, so nothing was saved.`,
		suggestion !== undefined
			? `Did you mean "${suggestion}"? character list shows them all.`
			: known.length > 0
				? `Use one of: ${known.join(", ")}. Or add pictures first: character add --name ${firstUnknown} --file <picture>`
				: `Add pictures first: character add --name ${firstUnknown} --file <picture>`,
	);
});

/**
 * Refuses, before anything is saved, a world that has no file, naming the closest one: a typo
 * would otherwise stop every later run on the post.
 */
const checkWorlds = Effect.fn("checkWorlds")(function* (
	ctx: Context,
	slug: string,
	patches: ReadonlyArray<BeatPatch>,
) {
	for (const patch of patches) {
		if (patch.world === undefined || patch.world === "") continue;
		yield* knownWorld(ctx, patch.world, (near) =>
			agentStep("beat_set", { post: slug, beat: patch.beat, world: near }),
		);
	}
});

/** `beat` in `world`; `""` leaves the key out, so the beat takes the post's world. */
const withWorld = (beat: Beat, world: string): Beat =>
	world === "" ? Struct.omit(beat, ["world"]) : { ...beat, world };

/** `beat` showing `characters`, each once in the order given; none leaves the key out. */
const withCharacters = (beat: Beat, characters: ReadonlyArray<string>): Beat =>
	characters.length === 0
		? Struct.omit(beat, ["characters"])
		: { ...beat, characters: [...new Set(characters)] };

/**
 * What image models' makers warn against in the prompts given, per beat, against the length the
 * image model in use reads best. Saved all the same: the user may know better.
 */
const promptWarningsOf = (
	ctx: Context,
	patches: ReadonlyArray<{ readonly beat: number; readonly prompt?: string | undefined }>,
) =>
	Effect.gen(function* () {
		const maker = yield* ImageMaker;
		const model = (yield* modelsFor(ctx, maker, "image"))[modelNameFor(ctx, maker, "image")];
		return patches.flatMap(({ beat, prompt }) =>
			prompt === undefined
				? []
				: promptWarnings(prompt, {
						maxWords: model?.promptWords,
						drawsNegatives: model === undefined || avoidRouteOf(model) === "omitted",
					}).map((warning) => `Beat ${beat}: ${warning}`),
		);
	}).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

export const beatSet = defineOperation({
	name: "beat_set",
	description: `Set beats' image prompts, story moments (hook, setup, tension, twist, vulnerable, payoff, cta), motion overrides, characters (people, mascots or products with reference pictures: character list) and worlds (a beat's own look, in place of the post's: world list). Pass them inline as beats, ${BEAT_ITEM}; from a JSON file of the same shape (from); or set one beat with beat and its prompt, moment, motion, characters or world. Use only one of the three. A new prompt or new characters make that beat's image out of date; a new prompt, new characters or another world need the user's approval. A new moment or motion makes the draft out of date. A beat with a clip takes no motion. Write each prompt as one scene in English sentences, subject first: who or what, doing what, where, then light, lens and framing. Say what the image shows ("an empty street", not "no people"), and keep text and logos out with the world's avoid list; leave style to the world and likeness to the characters' pictures and traits. Quality tags and over-long prompts are saved with a warning.`,
	params: {
		post: p.string("Post slug"),
		beats: p.optional(
			p.json(BeatList, `The beats' settings: ${BEAT_ITEM}; each beat once, prompts not blank`),
		),
		beat: p.optional(p.int("Beat index (with --prompt, --moment, --motion or --characters)")),
		prompt: p.optional(p.string("Image prompt for --beat")),
		moment: p.optional(p.literals(Moment.literals, "Story moment for --beat")),
		motion: p.optional(
			p.literals(MotionType.literals, "Motion for --beat, used instead of its moment's motion"),
		),
		characters: p.optional(
			p.string('Characters --beat shows, comma-separated (e.g. maria,leo); "" names none'),
		),
		world: p.optional(
			p.string(
				"World --beat is made in, in place of the post's (world list); \"\" goes back to the post's",
			),
		),
		continues: p.optional(
			p.json(
				Schema.Boolean,
				"Whether --beat is drawn from the image of the beat before it, sent as one of its pictures (not beat 0)",
			),
		),
		from: p.optional(
			p.string(`JSON file holding the beats' settings, like --beats; ${RELATIVE_PATH}`),
		),
	},
	output: Schema.Struct({
		updated: Schema.Int,
		missing: Schema.Array(Schema.Int),
		/** What to change in the prompts given, though they're saved: "Beat 3: …". */
		warnings: Schema.Array(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: [
		"beats",
		"beat",
		"prompt",
		"moment",
		"motion",
		"characters",
		"world",
		"continues",
		"from",
	],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("beat_set")(function* (input, ctx) {
		const patches = yield* checkPatches(yield* patchesOf(input));
		yield* checkCharacters(ctx, patches);
		yield* checkWorlds(ctx, input.post, patches);
		const post = yield* updatePost(ctx, input.post, "beat set", (current) => {
			// `refuseArchived` also refuses a post with unknown keys.
			if (current.archivedAt !== undefined || unknownKeysOf(current).length > 0)
				return refuseArchived(current, "beat set").pipe(Effect.as(current));
			const beats = current.beats;
			if (beats === undefined) {
				return Effect.fail(
					fail(
						"not-found",
						`${input.post} has no beats yet.`,
						`Plan them first: beat plan --post ${input.post}`,
					),
				);
			}
			const unknown = patches.filter((patch) => !beats.items.some((b) => b.index === patch.beat));
			if (unknown.length > 0) {
				return Effect.fail(
					fail(
						"usage",
						`No beat ${unknown.map((u) => u.beat).join(", ")} (the plan has 0–${beats.items.length - 1}).`,
						`See them with: beat plan --post ${input.post}`,
					),
				);
			}
			// Footage already moves: a clip beat is only cropped, never zoomed or panned.
			const moving = patches
				.filter((patch) => patch.motion !== undefined)
				.filter((patch) => beats.items.some((b) => b.index === patch.beat && b.clip !== undefined))
				.map((patch) => patch.beat);
			if (moving.length > 0) {
				const one = moving.length === 1;
				return Effect.fail(
					fail(
						"usage",
						`${one ? "Beat" : "Beats"} ${moving.join(", ")} ${one ? "has a clip" : "have clips"}, and clip beats don't move, so nothing was saved.`,
						`Leave motion out for ${one ? "it" : "them"}, or take the clip off first: clip remove --post ${input.post} --beat ${moving[0]}`,
					),
				);
			}
			const byBeat = new Map(patches.map((patch) => [patch.beat, patch]));
			const apply = (b: Beat): Beat => {
				const patch = byBeat.get(b.index);
				if (patch === undefined) return b;
				const patched: Beat = {
					...b,
					...(patch.prompt !== undefined ? { prompt: patch.prompt.trim() } : {}),
					...(patch.moment !== undefined ? { moment: patch.moment } : {}),
					...(patch.motion !== undefined ? { motion: patch.motion } : {}),
					// Only a beat that continues says so: false reads as before continuity existed.
					...(patch.continues === true ? { continues: true } : {}),
				};
				const unlinked = patch.continues === false ? Struct.omit(patched, ["continues"]) : patched;
				const cast =
					patch.characters === undefined ? unlinked : withCharacters(unlinked, patch.characters);
				return patch.world === undefined ? cast : withWorld(cast, patch.world);
			};
			return Effect.succeed(mapBeats(current, apply));
		});
		const missing = (post.beats?.items ?? [])
			.filter((b) => b.prompt === undefined)
			.map((b) => b.index);
		const warnings = yield* promptWarningsOf(ctx, patches);
		return { updated: patches.length, missing, warnings, ...(yield* nextOf(ctx, post)) };
	}),
	render: (o) =>
		`Updated ${o.updated} beat${o.updated === 1 ? "" : "s"}.${o.missing.length > 0 ? ` Still without a prompt: ${o.missing.join(", ")}.` : ""}${o.warnings.map((warning) => `\nWarning: ${warning}`).join("")}\nNext: ${o.next}`,
});
