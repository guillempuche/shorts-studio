import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_MOTION } from "@shorts-studio/domain/direction";
import { type DraftText, MediaTools, Renderer } from "@shorts-studio/usecases/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { withEnv } from "./env.ts";
import { ffmpegLayer, ffmpegRendererLayer, peakOf } from "./ffmpeg.ts";
import type { ProviderContext } from "./node.ts";
import { providerContext, providerOf } from "./test/context.ts";

/** ffmpeg's MediaTools with a stand-in for running ffprobe and ffmpeg. */
const mediaToolsWith = (run: ProviderContext["run"]) =>
	providerOf(MediaTools, ffmpegLayer, providerContext({ run }));

describe("ffmpeg duration", () => {
	it("should say the file is the problem when ffprobe runs but can't read it", async () => {
		// GIVEN an ffprobe that runs but can't read the file
		const media = await mediaToolsWith(async () => ({
			code: 1,
			stdout: "",
			stderr: "final.png: Invalid data found when processing input",
		}));

		// WHEN its duration is asked for
		const error = await Effect.runPromise(Effect.flip(media.duration("/videos/final.png")));

		// THEN it fails as a bad file, not as a missing tool
		expect(error.code).toBe("failed");
		expect(error.message).toContain("Invalid data");
		expect(error.fix).toContain("ffprobe can read");
	});

	it("should send the user to doctor when ffprobe can't start", async () => {
		// GIVEN no ffprobe on the PATH
		const media = await mediaToolsWith(() => Promise.reject(new Error("spawn ffprobe ENOENT")));

		// WHEN a duration is asked for
		const error = await Effect.runPromise(Effect.flip(media.duration("/videos/final.mp4")));

		// THEN it fails as a missing tool, with doctor as the next step
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain("doctor");
	});
});

describe("ffmpeg audioStreams", () => {
	it("should count the audio tracks ffprobe lists", async () => {
		// GIVEN an ffprobe that lists two audio tracks
		const media = await mediaToolsWith(async () => ({ code: 0, stdout: "1\n2\n", stderr: "" }));

		// WHEN the tracks are counted
		// THEN there are two
		expect(await Effect.runPromise(media.audioStreams("/videos/two.mov"))).toBe(2);
	});

	it("should find none in a video without sound", async () => {
		// GIVEN an ffprobe that lists no audio track
		const media = await mediaToolsWith(async () => ({ code: 0, stdout: "", stderr: "" }));

		// WHEN the tracks are counted
		// THEN there are none
		expect(await Effect.runPromise(media.audioStreams("/videos/mute.mp4"))).toBe(0);
	});

	it("should say a file ffprobe can't read isn't audio or video", async () => {
		// GIVEN an ffprobe that can't read the file
		const media = await mediaToolsWith(async () => ({
			code: 1,
			stdout: "",
			stderr: "notes.txt: Invalid data found when processing input",
		}));

		// WHEN the tracks are counted
		// THEN there's no answer, rather than a failure
		expect(await Effect.runPromise(media.audioStreams("/notes.txt"))).toBeUndefined();
	});
});

describe("ffmpeg peakDb", () => {
	it("should read volumedetect's max_volume", async () => {
		// GIVEN an ffmpeg whose volumedetect reports a peak of -3.2 dB
		const media = await mediaToolsWith(async () => ({
			code: 0,
			stdout: "",
			stderr:
				"[Parsed_volumedetect_0 @ 0x1] mean_volume: -20.1 dB\n[Parsed_volumedetect_0 @ 0x1] max_volume: -3.2 dB\n",
		}));

		// WHEN the peak is measured
		// THEN it is -3.2
		expect(await Effect.runPromise(media.peakDb("/a.m4a"))).toBe(-3.2);
	});

	it("should read pure zeros as minus infinity", () => {
		// GIVEN volumedetect's line for pure digital silence
		// THEN it reads as -Infinity
		expect(peakOf("max_volume: -inf dB")).toBe(Number.NEGATIVE_INFINITY);
	});

	it("should fail as a bad file when ffmpeg prints no level", async () => {
		// GIVEN an ffmpeg that can't read the file
		const media = await mediaToolsWith(async () => ({
			code: 1,
			stdout: "",
			stderr: "a.m4a: Invalid data",
		}));

		// WHEN the peak is measured
		const error = await Effect.runPromise(Effect.flip(media.peakDb("/a.m4a")));

		// THEN it fails as a bad file
		expect(error.code).toBe("failed");
		expect(error.message).toContain("Invalid data");
	});
});

describe("ffmpeg renderer", () => {
	const captions = {
		groups: [{ start: 0, end: 1, text: "Hello", words: [{ text: "Hello", start: 0, end: 0.5 }] }],
		style: { font: "Arial", fontSize: 80, highlight: false },
		hook: undefined,
	};
	const job = (text: DraftText | undefined) => ({
		cwd: tempDir(),
		beats: [{ start: 0, end: 1, image: "a.jpg", motion: DEFAULT_MOTION }],
		audio: undefined,
		text,
		output: "out.mp4",
	});

	/** The renderer for `render.text`, with an ffmpeg that records its arguments and succeeds. */
	const rendererWith = (text: "ass" | "takumi") => {
		const calls: Array<ReadonlyArray<string>> = [];
		const ctx = providerContext({
			config: { render: { text } },
			run: async (_tool, args) => {
				calls.push(args);
				return { code: 0, stdout: "", stderr: "" };
			},
		});
		const renderer = Effect.runSync(
			Effect.gen(function* () {
				return yield* Renderer;
			}).pipe(Effect.provide(withEnv(ffmpegRendererLayer, ctx))),
		);
		return { renderer, calls };
	};

	it("should burn in captions from a captions.ass written beside the post", async () => {
		// GIVEN the ass renderer and a job with a caption
		const { renderer, calls } = rendererWith("ass");
		const draft = job(captions);

		// WHEN it renders
		await Effect.runPromise(renderer.render(draft));

		// THEN captions.ass is written in the post folder and ffmpeg burns it in
		expect(readFileSync(join(draft.cwd, "captions.ass"), "utf8")).toContain(",Caption,");
		expect(calls[0]?.join(" ")).toContain("subtitles=filename=captions.ass");
	});

	it("should draw nothing over the beats when there are no captions and no hook", async () => {
		// GIVEN a job whose text is empty, as for music with no hook
		const { renderer, calls } = rendererWith("ass");
		const draft = job({ ...captions, groups: [], hook: "  " });

		// WHEN it renders
		await Effect.runPromise(renderer.render(draft));

		// THEN no captions file is written and no subtitles filter runs
		expect(existsSync(join(draft.cwd, "captions.ass"))).toBe(false);
		expect(calls[0]?.join(" ")).not.toContain("subtitles");
	});

	it("should fail with the fix for text with takumi, and still render jobs without text", async () => {
		// GIVEN render.text set to takumi, which this build doesn't have
		const { renderer, calls } = rendererWith("takumi");

		// WHEN a job with captions and a job without text render
		const error = await Effect.runPromise(Effect.flip(renderer.render(job(captions))));
		await Effect.runPromise(renderer.render(job(undefined)));

		// THEN the one with captions fails as a missing tool, saying to use ass
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain('"ass"');
		// AND the one without text renders, as CapCut clips do
		expect(calls).toHaveLength(1);
		// AND doctor shows the same problem
		const checks = await Effect.runPromise(renderer.checks);
		expect(checks).toMatchObject([{ name: "takumi", status: "fail", code: "missing-tool" }]);
	});
});
