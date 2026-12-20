// ffmpeg on real files: level and track checks, and on which frames burned-in captions show.
// pnpm test:integration (needs an ffmpeg with libass).

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CaptionGroup } from "@shorts-studio/domain/story/caption-groups";
import { DEFAULT_MOTION } from "@shorts-studio/domain/story/numbers";
import { textAt, textTimeline } from "@shorts-studio/domain/text-timeline";

import { SILENT_DB } from "@shorts-studio/usecases/operations/source";
import { MediaTools } from "@shorts-studio/usecases/ports";
import { Renderer } from "@shorts-studio/usecases/render/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { withEnv } from "./env.ts";
import { ffmpegLayer, ffmpegRendererLayer } from "./ffmpeg.ts";
import { providerContext, providerOf } from "./test/context.ts";
import { realDraftText } from "./test/draft-text.ts";

const media = () => providerOf(MediaTools, ffmpegLayer, providerContext());

/** A two-second file made by ffmpeg from `lavfi` sources, e.g. a tone or silence. */
const generated = (
	name: string,
	inputs: ReadonlyArray<string>,
	extra: ReadonlyArray<string> = [],
) => {
	const file = join(tempDir(), name);
	execFileSync("ffmpeg", [
		"-hide_banner",
		"-loglevel",
		"error",
		"-y",
		...inputs,
		"-t",
		"2",
		...extra,
		file,
	]);
	return file;
};

describe("ffmpeg on real files", () => {
	it("should hear a tone, with one audio track", async () => {
		// GIVEN a 440 Hz tone
		const tone = generated("tone.m4a", ["-f", "lavfi", "-i", "sine=frequency=440"]);
		const tools = await media();

		// WHEN its tracks and level are read
		// THEN it has one track, and peaks well above silence
		expect(await Effect.runPromise(tools.audioStreams(tone))).toBe(1);
		expect(await Effect.runPromise(tools.peakDb(tone))).toBeGreaterThan(SILENT_DB);
	});

	it("should find silence silent", async () => {
		// GIVEN two seconds of silence
		const silence = generated("silence.m4a", ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono"]);

		// WHEN its level is read
		// THEN it is at or below the silence threshold
		expect(await Effect.runPromise((await media()).peakDb(silence))).toBeLessThanOrEqual(SILENT_DB);
	});

	it("should find no audio track in a video without sound", async () => {
		// GIVEN a video with no audio
		const video = generated("mute.mp4", ["-f", "lavfi", "-i", "color=c=black:s=64x64"], ["-an"]);

		// WHEN its tracks are counted
		// THEN there are none
		expect(await Effect.runPromise((await media()).audioStreams(video))).toBe(0);
	});

	it("should not read a text file as audio", async () => {
		// GIVEN a text file
		const text = join(tempDir(), "notes.txt");
		writeFileSync(text, "hello\n");

		// WHEN its tracks are counted
		// THEN there's no answer
		expect(await Effect.runPromise((await media()).audioStreams(text))).toBeUndefined();
	});
});

/** Renders `groups` over a black still, 8 s long, and returns the draft's folder. */
const renderCaptions = async (groups: ReadonlyArray<CaptionGroup>, highlight: boolean) => {
	const dir = tempDir();
	execFileSync("ffmpeg", [
		"-hide_banner",
		"-loglevel",
		"error",
		"-f",
		"lavfi",
		"-i",
		"color=c=black:s=1344x2400",
		"-frames:v",
		"1",
		join(dir, "black.png"),
	]);
	const ctx = providerContext();
	const renderer = await Effect.runPromise(
		Effect.gen(function* () {
			return yield* Renderer;
		}).pipe(Effect.provide(withEnv(ffmpegRendererLayer, ctx))),
	);
	await Effect.runPromise(
		renderer.render({
			cwd: dir,
			beats: [
				{ start: 0, end: 8, image: "black.png", motion: { ...DEFAULT_MOTION, type: "hold" } },
			],
			audio: undefined,
			text: await realDraftText(ctx, { groups, fontSize: 200, highlight }),
			output: "draft.mp4",
		}),
	);
	return dir;
};

/** One signalstats value of every frame of `video`, in frame order. */
const frameStats = (video: string, key: "YAVG" | "UAVG"): ReadonlyArray<number> =>
	execFileSync(
		"ffprobe",
		[
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`movie=${video},signalstats`,
			"-show_entries",
			`frame_tags=lavfi.signalstats.${key}`,
			"-of",
			"csv=p=0",
		],
		{ encoding: "utf8" },
	)
		.trim()
		.split("\n")
		.map(Number);

const caption = (
	start: number,
	end: number,
	words: ReadonlyArray<[string, number]>,
): CaptionGroup => ({
	start,
	end,
	text: words.map(([text]) => text).join(" "),
	words: words.map(([text, at]) => ({ text, start: at, end: at + 0.1 })),
});

describe("burned-in captions", () => {
	it("should show each caption from the frame textAt gives, also where ffmpeg rounds times down", async () => {
		// GIVEN captions starting at 3.316 s (frame 99), 3.7 s (111) and 6.9 s (207), in wide letters
		// so each lights up its frame clearly
		const groups = [
			caption(3.316, 3.5, [["WWWW", 3.316]]),
			caption(3.7, 3.9, [["MMMM", 3.7]]),
			caption(6.9, 7.1, [["WWWW", 6.9]]),
		];
		const timeline = textTimeline(groups, { highlight: false }, undefined);

		// WHEN they're burned into a draft
		const dir = await renderCaptions(groups, false);

		// THEN every frame has text exactly when textAt says it does
		const luma = frameStats(join(dir, "draft.mp4"), "YAVG");
		const lit = luma.flatMap((y, frame) => (y > 18 ? [frame] : []));
		const expected = luma.flatMap((_, frame) =>
			textAt(timeline, frame).caption === undefined ? [] : [frame],
		);
		expect(lit).toEqual(expected);
		expect(lit.filter((frame) => !lit.includes(frame - 1))).toEqual([99, 111, 207]);
	});

	it("should turn a word the highlight colour on the frame textAt counts it spoken", async () => {
		// GIVEN a highlighted caption from 1 s to 2 s, its second word spoken from 1.5 s (frame 45)
		const groups = [
			caption(1, 2, [
				["AAA", 1],
				["BBB", 1.5],
			]),
		];

		// WHEN it's burned into a draft
		const dir = await renderCaptions(groups, true);

		// THEN the colour changes when the caption appears (frame 30), on frame 45, and when it ends
		const chroma = frameStats(join(dir, "draft.mp4"), "UAVG");
		const changes = chroma.flatMap((u, frame) =>
			frame > 0 && Math.abs(u - (chroma[frame - 1] ?? u)) > 0.05 ? [frame] : [],
		);
		expect(changes).toEqual([30, 45, 60]);
	});

	it("should switch words on their frames in a caption that starts the audio", async () => {
		// GIVEN a highlighted caption from 0 s whose words start on frames 0, 4 and 8
		const groups = [
			caption(0, 1, [
				["AAA", 0],
				["BBB", 0.133],
				["CCC", 0.267],
			]),
		];

		// WHEN it's burned into a draft
		const dir = await renderCaptions(groups, true);

		// THEN the colour changes on frame 0 (it appears), 4 and 8, and when it ends on frame 30
		const chroma = frameStats(join(dir, "draft.mp4"), "UAVG");
		const changes = chroma.flatMap((u, frame) =>
			frame > 0 && Math.abs(u - (chroma[frame - 1] ?? u)) > 0.05 ? [frame] : [],
		);
		expect(changes).toEqual([4, 8, 30]);
	});
});
