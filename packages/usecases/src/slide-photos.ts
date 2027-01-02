// The pictures slides show. Each comes from the post's own pictures (a beat's image, an attempt in
// its history, a frame of a beat's clip) or from a file the agent names, and becomes the slide's
// own copy in `images/`: upright, at most `SLIDE_PHOTO_MAX` on its long side, and named by what it
// came from, so the same picture is copied once however many slides or runs use it.
//
// A copy, not the file itself: Takumi ignores a phone photo's orientation and can't open very
// large pictures, and a slide keeps showing what the user reviewed when the beat gets a new image.

import { randomUUID } from "node:crypto";
import { existsSync, renameSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import type { PictureSize } from "@shorts-studio/kernel";
import {
	ClipTools,
	ensureDir,
	fail,
	fileHash,
	fileStep,
	inputFile,
	RELATIVE_PATH,
	type ShortsError,
} from "@shorts-studio/kernel";
import type { Beat, Context, Focus, Post, SlidePhoto } from "@shorts-studio/manifest";
import {
	attemptsOf,
	closedStruct,
	frameOf,
	framesOf,
	type HistoryLine,
	isAiImage,
	postDir,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { headOf, imageFormatOf } from "./image-format.ts";
import { inspectFile } from "./operations/image-import-folder.ts";

/** Where the agent wants a slide's picture from: exactly one of a beat, an attempt or a file. */
export const SlideImage = closedStruct(
	{
		beat: Schema.optionalKey(
			Schema.Int.annotate({
				description: "A beat's image, or its clip's frame at the beat's middle (0-based).",
			}),
		),
		at: Schema.optionalKey(
			Schema.Finite.annotate({
				description: "With beat: the clip's frame at this time of the post, in seconds.",
			}),
		),
		attempt: Schema.optionalKey(
			Schema.String.annotate({ description: "An image from post history, by its id." }),
		),
		file: Schema.optionalKey(
			Schema.String.annotate({
				description: `A JPEG, PNG, WebP or iPhone's HEIC of your own, copied into the post; ${RELATIVE_PATH}.`,
			}),
		),
		ai: Schema.optionalKey(
			Schema.Boolean.annotate({
				description:
					"With file: whether AI made the picture, as the user says; leave it out if they haven't. Midjourney downloads are recognised.",
			}),
		),
	},
	"A slide's image",
);
export type SlideImage = typeof SlideImage.Type;

/** A slide's picture, and where its crop sits unless the slide says: its beat's focus. */
export interface ResolvedPhoto {
	readonly photo: SlidePhoto;
	readonly focus: Focus | undefined;
}

/** What a picture is copied from, once the agent's choice is checked against the post. */
interface Source {
	readonly file: string;
	readonly hash: string;
	readonly fields: Pick<SlidePhoto, "source" | "beat" | "attempt" | "frame" | "origin" | "ai">;
	readonly extension: ".jpg" | ".png";
	/** The clip frame to take, for a clip. */
	readonly frame?: number;
	readonly focus?: Focus;
}

/** PNG keeps its transparency; everything else becomes JPEG. */
const extensionOf = (file: string): Source["extension"] =>
	extname(file).toLowerCase() === ".png" ? ".png" : ".jpg";

const beatOf = (post: Post, index: number): Effect.Effect<Beat, ShortsError> => {
	const beat = post.beats?.items.find((b) => b.index === index);
	return beat === undefined
		? Effect.fail(
				fail(
					"usage",
					`there's no beat ${index}`,
					`See the beats with: post show --post ${post.slug}`,
				),
			)
		: Effect.succeed(beat);
};

/**
 * The clip frame showing at `at`, or at the beat's middle, counted from the working copy's start
 * (where the beat starts); past a held clip's end, its last frame.
 */
const clipFrameOf = (
	post: Post,
	beat: Beat,
	frames: number,
	at: number | undefined,
): Effect.Effect<number, ShortsError> => {
	if (at === undefined) return Effect.succeed(Math.min(frames - 1, Math.floor(framesOf(beat) / 2)));
	if (at < beat.start || at >= beat.end) {
		return Effect.fail(
			fail(
				"usage",
				`${at} s isn't in beat ${beat.index}, which runs from ${beat.start} to ${beat.end} s`,
				`Give a time in that range, or see the beats with: post show --post ${post.slug}`,
			),
		);
	}
	return Effect.succeed(Math.min(frames - 1, frameOf(at) - frameOf(beat.start)));
};

/** A beat's picture: its clip's frame when it shows a clip, else its image. */
const beatSource = (ctx: Context, post: Post, index: number, at: number | undefined) =>
	Effect.gen(function* () {
		const beat = yield* beatOf(post, index);
		const dir = postDir(ctx, post.slug);
		if (beat.clip !== undefined) {
			const frame = yield* clipFrameOf(post, beat, beat.clip.frames, at);
			const source: Source = {
				file: join(dir, beat.clip.file),
				hash: beat.clip.hash,
				fields: {
					source: "clip",
					beat: index,
					frame,
					origin: beat.clip.origin,
					ai: beat.clip.origin === "ai",
				},
				extension: ".jpg",
				frame,
				focus: beat.clip.focus,
			};
			return source;
		}
		if (at !== undefined) {
			return yield* fail(
				"usage",
				`beat ${index} shows an image, not a clip, so it has no frame at ${at} s`,
				"Leave out at, or pick a beat with a clip.",
			);
		}
		if (beat.image === undefined) {
			return yield* fail(
				"usage",
				`beat ${index} has no image yet`,
				`Make it first (image generate --post ${post.slug} --beat ${index} --dry-run), or pick another picture.`,
			);
		}
		const source: Source = {
			file: join(dir, beat.image.file),
			hash: beat.image.hash,
			fields: { source: "beat", beat: index, ai: isAiImage(beat.image) },
			extension: extensionOf(beat.image.file),
			...(beat.image.focus === undefined ? {} : { focus: beat.image.focus }),
		};
		return source;
	});

/** An image attempt from the post's history, kept or not. */
const attemptSource = (
	ctx: Context,
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
	id: string,
): Effect.Effect<Source, ShortsError> => {
	const line = attemptsOf(lines).find((attempt) => attempt.id === id && attempt.job === "image");
	if (line === undefined) {
		return Effect.fail(
			fail(
				"not-found",
				`there's no image attempt ${id} in ${post.slug}'s history`,
				`List them with: post history --post ${post.slug}`,
			),
		);
	}
	return Effect.succeed({
		file: join(postDir(ctx, post.slug), line.file),
		hash: line.hash,
		fields: {
			source: "attempt",
			attempt: id,
			...(line.beat === undefined ? {} : { beat: line.beat }),
			ai: isAiImage(line),
		},
		extension: extensionOf(line.file),
		...(line.focus === undefined ? {} : { focus: line.focus }),
	});
};

/** A picture of the agent's own, checked by its first bytes, whatever its name says. */
const fileSource = (path: string, saidAi: boolean | undefined) =>
	Effect.gen(function* () {
		const file = yield* inputFile(path, "Check the path and try again.");
		const format = imageFormatOf(
			yield* fileStep(() => headOf(file), `Check that ${file} is readable, then run it again.`),
		);
		if (format === undefined) {
			return yield* fail(
				"usage",
				`${file} isn't a JPEG, PNG, WebP or HEIC picture, whatever its name says`,
				"Export it as JPEG, PNG or WebP.",
			);
		}
		// A Midjourney download's own marks win over what the agent was told.
		const ai = inspectFile(file).jobId === undefined ? saidAi : true;
		const source: Source = {
			file,
			hash: yield* fileHash(file),
			fields: { source: "file", ...(ai === undefined ? {} : { ai }) },
			extension: format === ".png" ? ".png" : ".jpg",
		};
		return source;
	});

/** Exactly one source, or a usage error saying which to give. */
const sourceOf = (
	ctx: Context,
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
	image: SlideImage,
): Effect.Effect<Source, ShortsError> => {
	const given = [image.beat, image.attempt, image.file].filter((part) => part !== undefined);
	if (given.length !== 1) {
		return Effect.fail(
			fail(
				"usage",
				"an image needs exactly one of beat, attempt or file",
				'Give one, e.g. {"beat": 3}, {"beat": 3, "at": 12.4}, {"attempt": "<id>"} or {"file": "photo.jpg"}.',
			),
		);
	}
	if (image.at !== undefined && image.beat === undefined) {
		return Effect.fail(
			fail("usage", "at goes with beat", 'Give both, e.g. {"beat": 3, "at": 12.4}.'),
		);
	}
	if (image.ai !== undefined && image.file === undefined) {
		return Effect.fail(
			fail(
				"usage",
				"ai goes with file: the post knows who made its own pictures",
				'Leave out ai, or give a file, e.g. {"file": "photo.jpg", "ai": false}.',
			),
		);
	}
	if (image.beat !== undefined) return beatSource(ctx, post, image.beat, image.at);
	if (image.attempt !== undefined) return attemptSource(ctx, post, lines, image.attempt);
	return fileSource(image.file as string, image.ai);
};

/** `images/slide-<source>[-f<frame>].<ext>`: what the copy came from names it. */
const copyNameOf = (source: Source): string =>
	`images/slide-${source.hash.slice(0, 12)}${source.frame === undefined ? "" : `-f${source.frame}`}${source.extension}`;

/**
 * Makes the copy under a temporary name and renames it into place, so a cut-off run never leaves
 * half a picture under the name a slide would trust.
 */
const makeCopy = (ctx: Context, slug: string, source: Source, name: string) =>
	Effect.gen(function* () {
		const tools = yield* ClipTools;
		const dir = postDir(ctx, slug);
		yield* ensureDir(join(dir, "images"));
		// Its own temporary name, so two runs in one process (an MCP server) never share one.
		const tmp = join(dir, name.replace(/(\.\w+)$/u, `.${randomUUID().slice(0, 8)}.tmp$1`));
		const size: PictureSize = yield* (
			source.frame === undefined
				? tools.photo(source.file, tmp)
				: tools.frame(source.file, source.frame, tmp)
		).pipe(
			Effect.andThen((made) =>
				fileStep(
					() => {
						renameSync(tmp, join(dir, name));
						return made;
					},
					`Check that ${join(dir, "images")} can be written.`,
				),
			),
			Effect.ensuring(Effect.sync(() => rmSync(tmp, { force: true }))),
		);
		return { size, hash: yield* fileHash(join(dir, name)) };
	});

/**
 * The slide's own picture for `image`: a copy a slide already has is reused, else one is made.
 * `known` are the pictures the post's slides already hold.
 */
export const resolveSlidePhoto = (
	ctx: Context,
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
	image: SlideImage,
	known: ReadonlyArray<SlidePhoto>,
): Effect.Effect<ResolvedPhoto, ShortsError, ClipTools> =>
	Effect.gen(function* () {
		const source = yield* sourceOf(ctx, post, lines, image);
		const name = copyNameOf(source);
		const file = join(postDir(ctx, post.slug), name);
		const recorded = known.find((photo) => photo.file === name);
		// A copy is reused only while it's still the picture recorded: one edited or deleted by
		// hand is made again, so setting the image again is always the fix.
		const reused =
			recorded !== undefined && existsSync(file) && (yield* fileHash(file)) === recorded.hash
				? recorded
				: undefined;
		if (reused === undefined && !existsSync(source.file)) {
			// Said apart from a damaged picture: on a machine the media wasn't synced to, it's the fix.
			return yield* fail(
				"not-found",
				`${source.file} is gone, so its picture can't be copied`,
				"Bring the post's images/ and clips/ over from the machine that made them, or pick another picture.",
			);
		}
		const made =
			reused === undefined
				? yield* makeCopy(ctx, post.slug, source, name)
				: { size: { width: reused.width, height: reused.height }, hash: reused.hash };
		// Kept when the slides are set again without it, so the user isn't asked twice. An answer
		// given now is in `source.fields`, spread last, and wins.
		const saidBefore = known.find(
			(photo) => photo.sourceHash === source.hash && photo.ai !== undefined,
		)?.ai;
		return {
			photo: {
				file: name,
				hash: made.hash,
				width: made.size.width,
				height: made.size.height,
				sourceHash: source.hash,
				...(saidBefore === undefined ? {} : { ai: saidBefore }),
				...source.fields,
			},
			focus: source.focus,
		};
	});
