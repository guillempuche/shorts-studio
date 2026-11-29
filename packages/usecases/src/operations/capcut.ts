/**
 * `capcut export`: everything needed to rebuild the approved draft in CapCut desktop without
 * re-timing a single beat.
 *
 * CapCut has no import format for a whole timeline, and its project files are an unofficial
 * format that breaks between versions. So the hand-off is plain media: one clip per beat, in
 * order, with its motion already applied; the audio; the captions as SRT; and a clean draft to
 * line the clips up against. CapCut desktop imports SRT; the mobile app can't.
 */

import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { FRAME, framesOf, motionOf, type RenderBeat } from "@shorts-studio/domain/direction";
import { fail } from "@shorts-studio/domain/errors";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { fileStep, writeFileAtomic } from "../files.ts";
import { freshnessOf, ownInputsMatch } from "../freshness.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { MediaTools, Renderer } from "../ports.ts";
import { postDir, readPost, refuseArchived } from "../post-store.ts";
import { type InRenderSlot, withRender } from "../slots.ts";
import { NextFields, nextOf, nextStep, refuseUnapproved } from "./post.ts";

const FOLDER = "capcut";

const instructions = (clips: number, muted: boolean): string =>
	[
		"Rebuilding this draft in CapCut desktop",
		"",
		`1. New project, 9:16. Import the ${clips} files in clips/ and drag them onto the timeline in name order.`,
		muted
			? "2. The audio isn't included: it's someone else's. Publish with the platform's in-app sound."
			: "2. Import audio.m4a onto the audio track, starting at 0.",
		"3. Captions: Text > Captions > Import, and choose captions.srt.",
		"4. draft-clean.mp4 is the whole draft without captions: put it on a track below to check timing, then remove it.",
		"",
	].join("\n");

/**
 * The run itself, under the post's render lock: it reads the post again there, and holds a render
 * slot only while ffmpeg runs.
 */
const runCapcutExport = Effect.fnUntraced(function* (
	input: { readonly post: string; readonly mute: boolean },
	ctx: Context,
	inSlot: InRenderSlot,
) {
	const post = yield* readPost(ctx, input.post);
	yield* refuseArchived(post, "capcut export");
	const beats = post.beats?.items ?? [];
	if (
		post.audio === undefined ||
		post.draft === undefined ||
		beats.some((b) => b.image === undefined)
	) {
		return yield* fail(
			"not-found",
			`${input.post} has no complete draft to export.`,
			yield* nextStep(ctx, post),
		);
	}
	// Checks the review, not the stage, so a post past its final video can still export again.
	yield* refuseUnapproved(ctx, post, "capcut export");
	// The clips are rebuilt from the beats as they are now, so they must still be the ones
	// the approved draft was rendered from, with every image file there.
	// A new caption look doesn't count: the export has no burned-in text.
	const media = yield* MediaTools;
	const renderer = yield* Renderer;
	if (!ownInputsMatch(ctx, post, renderer.videoVersion)) {
		return yield* fail(
			"stale",
			`${input.post}'s audio, transcript, beats, images or hook changed after the draft was approved, so the export wouldn't match it.`,
			yield* nextStep(ctx, post),
		);
	}
	const gone = (yield* freshnessOf(ctx, post)).images
		.filter((image) => image.why === "file-gone")
		.map((image) => image.beat);
	if (gone.length > 0) {
		return yield* fail(
			"not-found",
			`${input.post} has no image file for ${gone.length === 1 ? "beat" : "beats"} ${gone.join(", ")}, so nothing was exported.`,
			yield* nextStep(ctx, post),
		);
	}
	const muted = input.mute || post.audio.origin === "others";
	const dir = postDir(ctx, input.post);
	const out = join(dir, FOLDER);
	yield* fileStep(() => {
		rmSync(out, { recursive: true, force: true });
		mkdirSync(join(out, "clips"), { recursive: true });
	}, `Check that ${dir} is writable, then run it again.`);

	const renderBeats: ReadonlyArray<RenderBeat> = beats.map((b) => ({
		start: b.start,
		end: b.end,
		image: b.image?.file ?? "",
		motion: motionOf(b.moment, b.motion),
	}));
	ctx.log(`Exporting ${beats.length} clips…`);
	// Each clip starts at 0 with exactly the frames its beat has in the draft, so the clips
	// laid end to end match the draft frame for frame. One slot covers every ffmpeg run, never two.
	const clips = Effect.forEach(
		renderBeats,
		(beat, i) =>
			renderer.render({
				cwd: dir,
				beats: [{ ...beat, start: 0, end: framesOf(beat) / FRAME.fps }],
				audio: undefined,
				text: undefined,
				output: join(
					FOLDER,
					"clips",
					`${String(i + 1).padStart(2, "0")}-beat-${String(i).padStart(2, "0")}.mp4`,
				),
			}),
		{ discard: true },
	);
	const clean = renderer.render({
		cwd: dir,
		beats: renderBeats,
		audio: muted ? undefined : post.audio.file,
		text: undefined,
		output: join(FOLDER, "draft-clean.mp4"),
	});
	const audio = muted
		? Effect.void
		: media.copyAudio(dir, post.audio.file, join(FOLDER, "audio.m4a"));
	yield* inSlot(Effect.andThen(clips, clean).pipe(Effect.andThen(audio)));
	// Copy the captions from the last render, so the SRT matches what was approved.
	yield* Effect.try({
		try: () => copyFileSync(join(dir, "captions.srt"), join(out, "captions.srt")),
		catch: () =>
			fail(
				"not-found",
				"captions.srt is missing.",
				`Render the draft again: draft render --post ${input.post} --force`,
			),
	});
	yield* writeFileAtomic(join(out, "README.txt"), instructions(beats.length, muted));
	return {
		dir: out,
		clips: beats.length,
		muted,
		...(yield* nextOf(ctx, post, { exported: true })),
	};
});

export const capcutExport = defineOperation({
	name: "capcut_export",
	description:
		"Export an approved draft for CapCut desktop: capcut/clips/ (one clip per beat with its motion, in order), audio.m4a, captions.srt and draft-clean.mp4. Leaves out audio from someone else's reel (origin others). --mute always leaves the audio out.",
	params: {
		post: p.string("Post slug"),
		mute: p.boolean("Leave the audio out even if it's yours"),
	},
	output: Schema.Struct({
		dir: Schema.String,
		clips: Schema.Int,
		muted: Schema.Boolean,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("capcut_export")(function* (input, ctx, mode: RunMode) {
		// Read first outside the lock: a post that isn't there has no folder to lock.
		yield* readPost(ctx, input.post);
		return yield* withRender(ctx, input.post, "capcut export", mode, (inSlot) =>
			runCapcutExport(input, ctx, inSlot),
		);
	}),
	render: (o) =>
		`Exported ${o.clips} clips${o.muted ? " (no audio: use the platform's sound)" : ""} to ${o.dir}\nSee README.txt there for the CapCut steps.\nNext: ${o.next}`,
});
