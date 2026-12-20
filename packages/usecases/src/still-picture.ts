// One frame of a post as a picture, drawn from the beats' own files rather than the rendered
// draft: what `draft preview` shows with the draft's text, and what a cover shows under its hook.

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fail } from "@shorts-studio/domain/errors";
import { FRAME, frameOf } from "@shorts-studio/domain/manifest/numbers";
import type { DraftHints } from "@shorts-studio/domain/manifest/world-file";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { motionAt } from "@shorts-studio/domain/render/numbers";
import { motionOf } from "@shorts-studio/domain/story/numbers";
import { Effect } from "effect";
import type { Context } from "./context.ts";
import { fileStep } from "./files.ts";
import { nextStep } from "./operations/post.ts";
import type { StillPicture } from "./render/ports.ts";
import { finishOf } from "./render-beats.ts";

/**
 * What beat `beat` shows on frame `frame` of the draft, from its files, moved and finished by its
 * world's `hints`. Inside a cut's window it shows the beat alone.
 */
export const pictureAt = (
	dir: string,
	beat: Beat,
	frame: number,
	hints: DraftHints | undefined,
): StillPicture => {
	const intoBeat = frame - frameOf(beat.start);
	const finish = finishOf(hints);
	const finished = finish === undefined ? {} : { finish };
	if (beat.clip !== undefined) {
		// A held clip keeps its last frame for the rest of the beat; one the beat outgrew shows its
		// last frame too, and the result says it's too short.
		const clipFrame = Math.min(intoBeat, beat.clip.frames - 1);
		return {
			kind: "clip",
			file: join(dir, beat.clip.file),
			second: clipFrame / FRAME.fps,
			focus: beat.clip.focus,
			...finished,
		};
	}
	if (beat.image === undefined) return { kind: "none" };
	const beatFrames = Math.max(1, frameOf(beat.end) - frameOf(beat.start));
	return {
		kind: "image",
		file: join(dir, beat.image.file),
		view: motionAt(motionOf(beat.moment, beat.motion, hints?.motionSpeed), intoBeat, beatFrames),
		...finished,
	};
};

/** The beats and audio a still needs, or what to do first. */
export const previewable = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const beats = post.beats?.items ?? [];
		if (post.audio === undefined || beats.length === 0) {
			return yield* fail(
				"not-found",
				`${post.slug} has no beats to draw yet.`,
				yield* nextStep(ctx, post),
			);
		}
		return { audio: post.audio, beats };
	});

/** A scoped folder inside `parent`, removed when the scope closes, whatever happened. */
export const scopedTempDir = (parent: string, prefix: string) =>
	Effect.acquireRelease(
		fileStep(() => mkdtempSync(join(parent, prefix)), `Check that ${parent} can be written.`),
		(dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
	);
