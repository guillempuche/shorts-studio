// Recording attempts. Every image a beat gets is written to a file of its own, which never moves,
// and gets a line in the post's history; post.json names the current one. A command records an
// attempt and, when it's the new current image, points the beat at it, in one update under the
// post's lock.

import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { hashOf } from "@shorts-studio/kernel";
import { Effect } from "effect";
import type { AttemptLine, HistoryLine } from "../domain/attempts.ts";
import { type Beat, mapBeats, type Post } from "../domain/post.ts";
import { withoutFlag } from "../domain/safety-flag.ts";
import type { Context } from "./context.ts";
import { AttemptHistory } from "./ports.ts";
import { postDir, updatePost } from "./post-store.ts";

/** A post's history. Without the post's lock, a line still being written is left out. */
export const readHistory = (ctx: Context, slug: string, { locked = false } = {}) =>
	AttemptHistory.use((history) => history.read(postDir(ctx, slug), { locked }));

/** The attempt id of a paid request: from its reservation, so fetching it again gives the same. */
export const attemptIdOf = (ledgerId: string): string => ledgerId.replaceAll("-", "").slice(0, 12);

export const newAttemptId = (): string => attemptIdOf(randomUUID());

/**
 * Where an attempt's image is kept, relative to the post's folder: `images/beat-03-<id>.jpg`. Paths
 * saved in post.json use `/` on every OS, so a posts folder shared with a Mac or Linux still reads.
 */
export const attemptFile = (beat: number, id: string, extension: string): string =>
	posix.join("images", `beat-${String(beat).padStart(2, "0")}-${id}${extension}`);

/** Where an AI clip's video is kept as it came, relative to the post's folder: `clips/ai-beat-03-<id>.mp4`. */
export const clipAttemptFile = (beat: number, id: string): string =>
	posix.join("clips", `ai-beat-${String(beat).padStart(2, "0")}-${id}.mp4`);

/**
 * The line for a beat's image made before history was kept, so replacing it doesn't lose the way
 * back. Its id comes from the file, so recording it twice gives one attempt.
 */
const lineBeforeHistory = (beat: Beat, at: string): ReadonlyArray<AttemptLine> => {
	const image = beat.image;
	if (image === undefined || image.attempt !== undefined) return [];
	return [
		{
			type: "attempt",
			id: hashOf(image.file, image.hash).slice(0, 12),
			at,
			job: "image",
			beat: beat.index,
			source: image.source,
			provider: image.provider,
			model: image.model,
			...(image.origin === undefined ? {} : { origin: image.origin }),
			seed: image.seed,
			...(image.prompt === undefined ? {} : { prompt: image.prompt }),
			...(image.references === undefined ? {} : { references: image.references }),
			...(image.focus === undefined ? {} : { focus: image.focus }),
			file: image.file,
			hash: image.hash,
			inputHash: image.inputHash,
			before: true,
		},
	];
};

/** The beat's image as `line` made it. */
export const imageOf = (line: AttemptLine): NonNullable<Beat["image"]> => ({
	file: line.file,
	hash: line.hash,
	inputHash: line.inputHash,
	provider: line.provider,
	model: line.model,
	seed: line.seed ?? 0,
	source: line.source,
	...(line.origin === undefined ? {} : { origin: line.origin }),
	...(line.prompt === undefined ? {} : { prompt: line.prompt }),
	...(line.references === undefined ? {} : { references: line.references }),
	...(line.continuity === undefined ? {} : { continuity: line.continuity }),
	...(line.world === undefined ? {} : { world: line.world }),
	...(line.focus === undefined ? {} : { focus: line.focus }),
	attempt: line.id,
});

/**
 * Beat `index` made current from `line`, recording first the image it replaces when that one
 * predates history: the lines to add and the post to write, for an `updatePost` change. A new
 * image clears the beat's flag: it no longer waits for a fix.
 */
export const makeCurrent = (
	post: Post,
	index: number,
	line: AttemptLine,
	at: string,
	change: (beat: Beat) => Beat = (beat) => beat,
): { readonly lines: ReadonlyArray<HistoryLine>; readonly post: Post } => {
	const replaced = post.beats?.items.find((beat) => beat.index === index);
	return {
		lines: replaced === undefined ? [] : lineBeforeHistory(replaced, at),
		post: mapBeats(post, (beat) =>
			beat.index === index ? { ...withoutFlag(change(beat)), image: imageOf(line) } : beat,
		),
	};
};

/**
 * Records `line` as an attempt at beat `line.beat`, and with `current` makes it the beat's image;
 * `change` applies to the beat either way. One update, so the line and the post are written
 * together under the post's lock.
 */
export const recordAttempt = (
	ctx: Context,
	slug: string,
	command: string,
	line: AttemptLine,
	{
		current,
		change = (beat) => beat,
	}: {
		readonly current: boolean;
		readonly change?: (beat: Beat) => Beat;
	},
) =>
	updatePost(ctx, slug, command, (post) =>
		AttemptHistory.use((history) => {
			const index = line.beat ?? -1;
			const next = current
				? makeCurrent(post, index, line, line.at, change)
				: { lines: [], post: mapBeats(post, (b) => (b.index === index ? change(b) : b)) };
			return history.append(postDir(ctx, slug), [...next.lines, line]).pipe(Effect.as(next.post));
		}),
	);

/** One attempt `recordAttempts` writes, and whether it becomes its beat's image. */
export interface AttemptToRecord {
	readonly line: AttemptLine;
	readonly current: boolean;
}

/**
 * Records several attempts in one update, so a run that brings many images writes all of them or
 * none: each one current is made its beat's image in turn, as `recordAttempt` does.
 */
export const recordAttempts = (
	ctx: Context,
	slug: string,
	command: string,
	attempts: ReadonlyArray<AttemptToRecord>,
) =>
	updatePost(ctx, slug, command, (post) =>
		AttemptHistory.use((history) => {
			const lines: Array<HistoryLine> = [];
			let next = post;
			for (const { line, current } of attempts) {
				if (current) {
					const made = makeCurrent(next, line.beat ?? -1, line, line.at);
					lines.push(...made.lines);
					next = made.post;
				}
				lines.push(line);
			}
			return history.append(postDir(ctx, slug), lines).pipe(Effect.as(next));
		}),
	);

/**
 * Records `line`, an attempt for the whole post such as a voice-over, and applies `change` to the
 * post in the same update, so the line and what it made current are written together.
 */
export const recordPostAttempt = (
	ctx: Context,
	slug: string,
	command: string,
	line: AttemptLine,
	change: (post: Post) => Post,
) =>
	updatePost(ctx, slug, command, (post) =>
		AttemptHistory.use((history) =>
			history.append(postDir(ctx, slug), [line]).pipe(Effect.as(change(post))),
		),
	);

/**
 * Where a finished audio file is kept, relative to the post's folder: `audio/voice-<hash>.m4a`. Its
 * name comes from its content, so no other audio is ever written over it.
 */
export const audioFile = (kind: "audio" | "voice" | "music", hash: string): string =>
	posix.join("audio", `${kind}-${hash.slice(0, 12)}.m4a`);
