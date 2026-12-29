// `post fork`: a new post from another post's story, to try it again (in another world, say)
// without touching the first. It carries what's on screen and in the captions, and none of the
// decisions: the fork's script waits for the user's approval like any new post's.
//
// Nothing is paid for. Each current image and AI clip is copied as a new attempt marked as coming
// from the source, at no cost, so reports count it once, on the post that paid for it. Each
// beat's seed is pinned to the source's, since seeds derive from the slug: the copies then still
// fit their beats, and `image generate` makes only what changed.

import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { type AttemptLine, attemptsOf } from "@shorts-studio/domain/attempts";
import type { BeatClip } from "@shorts-studio/domain/manifest/clip";
import { modeOf } from "@shorts-studio/domain/mode";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { agentStep, copyInto, daysNow, definedArgs, fail } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { attemptFile, clipAttemptFile, newAttemptId, readHistory } from "../history.ts";
import { seedOf } from "../manifest/beat-seed.ts";
import { AttemptHistory } from "../manifest/ports.ts";
import { defineOperation, p } from "../operation.ts";
import { dateNote } from "../post-names.ts";
import { createPost, postDir, readPost, withImagesLock } from "../post-store.ts";
import { knownWorld } from "../worlds.ts";

import { newSlug, nextOf, PricedNextFields, withPrice } from "./post.ts";

/** A copied file: where it is in the source's folder, and where it goes in the fork's. */
interface Copy {
	readonly from: string;
	readonly to: string;
}

/** What the fork's beats need besides post.json: the files to copy, and the attempts to record. */
interface Carried {
	readonly beats: ReadonlyArray<Beat>;
	readonly copies: ReadonlyArray<Copy>;
	readonly attempts: ReadonlyArray<AttemptLine>;
}

/**
 * The source's script, as a fork carries it: the file and what it asks for, never its approval.
 * An allow-list, so a field added to the approval later can't come along by default.
 */
const scriptOf = (source: Post): Post["script"] =>
	source.script === undefined
		? undefined
		: {
				file: source.script.file,
				hash: source.script.hash,
				...(source.script.hook === undefined ? {} : { hook: source.script.hook }),
				...(source.script.spoken === undefined ? {} : { spoken: source.script.spoken }),
			};

/**
 * The source's kept audio as the fork's own: the same file, but none of the attempts that made it,
 * so the bed's link to a voice-over attempt goes with them.
 */
const audioOf = (source: Post): Pick<Post, "audio" | "music"> => {
	const withoutAttempt = <A extends { readonly attempt?: string }>(audio: A) => {
		const { attempt: _, ...rest } = audio;
		return rest;
	};
	return {
		...(source.audio === undefined ? {} : { audio: withoutAttempt(source.audio) }),
		...(source.music === undefined
			? {}
			: {
					music: (({ forVoice: _, ...bed }) => bed)(withoutAttempt(source.music)),
				}),
	};
};

/**
 * Each beat as the fork has it: its seed pinned, nothing waiting at a provider or flagged, its
 * world cleared when the fork goes to another, and its current image and clip copied as attempts
 * from the source.
 */
const carriedBeats = (
	source: Post,
	history: ReadonlyArray<AttemptLine>,
	at: string,
	clearWorlds: boolean,
): Carried => {
	const lineOf = (id: string | undefined) =>
		id === undefined ? undefined : history.find((line) => line.id === id);
	const copies: Array<Copy> = [];
	const attempts: Array<AttemptLine> = [];
	const fromSource = { from: source.slug, usd: 0, at } as const;
	const beats = (source.beats?.items ?? []).map((beat): Beat => {
		const { pending: _p, clipRequest: _c, flagged: _f, world, image, clip, ...rest } = beat;
		const seed = seedOf(source.slug, beat);
		const keptWorld = clearWorlds || world === undefined ? {} : { world };
		const copiedImage = image === undefined ? undefined : copyImage(beat.index, image);
		const copiedClip = clip === undefined ? undefined : copyClip(beat.index, clip);
		return {
			...rest,
			seed,
			...keptWorld,
			...(copiedImage === undefined ? {} : { image: copiedImage }),
			...(copiedClip === undefined ? {} : { clip: copiedClip }),
		};
	});

	function copyImage(index: number, image: NonNullable<Beat["image"]>): NonNullable<Beat["image"]> {
		const id = newAttemptId();
		const file = attemptFile(index, id, extname(image.file));
		copies.push({ from: image.file, to: file });
		const made = lineOf(image.attempt);
		attempts.push({
			...(made === undefined ? lineOfImage(index, image) : copiedLine(made)),
			id,
			...fromSource,
			file,
		});
		const { picked: _, ...rest } = image;
		return { ...rest, file, attempt: id };
	}

	function copyClip(index: number, clip: BeatClip): BeatClip {
		// The working copy is named by what it was cut from, so it keeps its name.
		copies.push({ from: clip.file, to: clip.file });
		const made = lineOf(clip.ai?.attempt);
		if (clip.ai === undefined || made === undefined) return clip;
		const id = newAttemptId();
		const raw = clipAttemptFile(index, id);
		copies.push({ from: made.file, to: raw });
		attempts.push({ ...copiedLine(made), id, ...fromSource, file: raw });
		return { ...clip, ai: { ...clip.ai, attempt: id } };
	}

	return { beats, copies, attempts };
};

/**
 * An attempt as a fork records it: what made it, without what tied it to the source's spending
 * (its reservation), its history, or how it was chosen there: in the fork it's the beat's own
 * image, not a look still to pick or a try beside it.
 */
const copiedLine = (line: AttemptLine): AttemptLine => {
	const { ledgerId: _l, before: _b, offered: _o, tried: _t, ...made } = line;
	return made;
};

/** The line for a current image made before history was kept, from what the beat recorded. */
const lineOfImage = (index: number, image: NonNullable<Beat["image"]>): AttemptLine => ({
	type: "attempt",
	id: "",
	at: "",
	job: "image",
	beat: index,
	source: image.source,
	provider: image.provider,
	model: image.model,
	...(image.origin === undefined ? {} : { origin: image.origin }),
	seed: image.seed,
	...(image.prompt === undefined ? {} : { prompt: image.prompt }),
	...(image.world === undefined ? {} : { world: image.world }),
	...(image.references === undefined ? {} : { references: image.references }),
	...(image.continuity === undefined ? {} : { continuity: image.continuity }),
	file: image.file,
	hash: image.hash,
	inputHash: image.inputHash,
});

/** Refuses a slug some post already has, before anything is copied into its folder. */
const refuseTaken = (ctx: Context, slug: string) =>
	existsSync(join(postDir(ctx, slug), "post.json"))
		? Effect.fail(
				fail(
					"conflict",
					`Post "${slug}" already exists, so nothing was forked.`,
					`Choose another name, or show it with: post show --post ${slug}`,
					[agentStep("post_show", { post: slug })],
				),
			)
		: Effect.void;

/**
 * Refuses a source with a request still waiting at a provider: a fork that carried it would let
 * two posts fetch, and settle, one paid request.
 */
const refuseWaiting = (source: Post) => {
	const waiting = (source.beats?.items ?? [])
		.filter((beat) => beat.pending !== undefined || beat.clipRequest !== undefined)
		.map((beat) => beat.index);
	return waiting.length === 0
		? Effect.void
		: Effect.fail(
				fail(
					"conflict",
					`${source.slug} has ${waiting.length === 1 ? "a request" : "requests"} paid for and not fetched yet (beat ${waiting.join(", ")}), so nothing was forked.`,
					`Fetch ${waiting.length === 1 ? "it" : "them"} first, at no cost: image generate --post ${source.slug} --beat ${waiting.join(",")} --dry-run shows how. Then fork again.`,
					[
						agentStep("image_generate", {
							post: source.slug,
							beat: waiting.join(","),
							dryRun: true,
						}),
					],
				),
			);
};

export const postFork = defineOperation({
	name: "post_fork",
	description:
		"Make a new post from another post's story: the same audio, transcript, captions, script, beats (prompts, characters, worlds, continuity and seeds), brand and mode. Each current image and clip is copied at no cost, and stays while it still fits its beat. With world, every beat is drawn in that world instead. Carries no decisions: the fork's script waits for the user's approval like any new post. Spends nothing.",
	params: {
		from: p.string("The post to fork, by slug; an archived one too"),
		post: p.string("Slug for the new post, e.g. grandma-night"),
		world: p.optional(
			p.string("World every beat of the fork is drawn in (world list); unset: the source's"),
		),
	},
	output: Schema.Struct({
		slug: Schema.String,
		/** Today's date went in front of the name given: whether later commands can leave it out. */
		dateNote: Schema.optionalKey(Schema.String),
		dir: Schema.String,
		forkedFrom: Schema.String,
		/** How many images and clips were copied, each at no cost. */
		copied: Schema.Int,
		world: Schema.optionalKey(Schema.String),
		...PricedNextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: false },
	run: Effect.fn("post_fork")(function* (input, ctx) {
		const world =
			input.world === undefined
				? undefined
				: yield* knownWorld(ctx, input.world, (closest) =>
						agentStep("post_fork", { ...definedArgs(input), world: closest }),
					);
		const { at, today } = daysNow(ctx);
		const slug = yield* newSlug(input.post, today);
		// Before the post is made, so it doesn't count itself.
		const dated = yield* dateNote(ctx, input.post, slug);
		// Read first outside the lock: a post that isn't there has no folder to lock.
		yield* readPost(ctx, input.from);
		// Held while the files are copied, so no run of the source changes its images meanwhile.
		const fork = yield* withImagesLock(
			ctx,
			input.from,
			"post fork",
			Effect.gen(function* () {
				const source = yield* readPost(ctx, input.from);
				yield* refuseWaiting(source);
				const history = attemptsOf(yield* readHistory(ctx, source.slug));
				const carried = carriedBeats(source, history, at, world !== undefined);
				yield* refuseTaken(ctx, slug);
				// The files first and post.json last: a copy that fails leaves no post behind.
				yield* Effect.forEach(
					[...sourceFiles(source), ...carried.copies],
					({ from, to }) => copyInto(postDir(ctx, source.slug), postDir(ctx, slug), from, to),
					{ discard: true },
				);
				yield* AttemptHistory.use((lines) => lines.append(postDir(ctx, slug), carried.attempts));
				const created = yield* createPost(ctx, forkOf(source, slug, at, world, carried));
				return { post: created, copied: carried.attempts.length };
			}),
		);
		const post = fork.post;
		return {
			slug,
			...(dated === undefined ? {} : { dateNote: dated }),
			dir: postDir(ctx, slug),
			forkedFrom: input.from,
			copied: fork.copied,
			...(post.world === undefined ? {} : { world: post.world }),
			...(yield* withPrice(ctx, post, yield* nextOf(ctx, post))),
		};
	}),
	render: (o) =>
		[
			`Forked ${o.forkedFrom} as ${o.slug}${o.world === undefined ? "" : ` in ${o.world}`}, copying ${o.copied} image${o.copied === 1 ? "" : "s"} and clip${o.copied === 1 ? "" : "s"} at no cost`,
			`  ${o.dir}`,
			...(o.dateNote === undefined ? [] : [`  ${o.dateNote}`]),
			`Next: ${o.next}`,
		].join("\n"),
});

/** The fork's post.json, before its revision: the source's story, none of its decisions. */
const forkOf = (
	source: Post,
	slug: string,
	at: string,
	world: string | undefined,
	carried: Carried,
): Omit<Post, "revision" | "manifestVersion"> => {
	const script = scriptOf(source);
	const newWorld = world ?? source.world;
	return {
		slug,
		createdAt: at,
		mode: modeOf(source),
		forkedFrom: source.slug,
		...(source.brand === undefined ? {} : { brand: source.brand }),
		...(newWorld === undefined ? {} : { world: newWorld }),
		...(source.brief === undefined ? {} : { brief: source.brief }),
		...(script === undefined ? {} : { script }),
		...audioOf(source),
		...(source.transcript === undefined ? {} : { transcript: source.transcript }),
		...(source.captionEdits === undefined ? {} : { captionEdits: source.captionEdits }),
		...(source.beats === undefined ? {} : { beats: { ...source.beats, items: carried.beats } }),
		...(source.aiGenerated === undefined ? {} : { aiGenerated: source.aiGenerated }),
	};
};

/** The source's own files the fork reads besides its beats': the script, audio and transcript. */
const sourceFiles = (source: Post): ReadonlyArray<Copy> =>
	[source.script?.file, source.audio?.file, source.music?.file, source.transcript?.file]
		.filter((file): file is string => file !== undefined)
		.map((file) => ({ from: file, to: file }));
