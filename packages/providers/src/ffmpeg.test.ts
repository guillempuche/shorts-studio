import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import { DEFAULT_MOTION } from "@shorts-studio/domain/story/numbers";
import { MediaTools } from "@shorts-studio/usecases/ports";
import type { DraftText } from "@shorts-studio/usecases/render/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { draftTextWith, sharedShippedFonts } from "@shorts-studio/usecases/test/fonts";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { ffmpegLayer, makeRenderer, peakOf } from "./ffmpeg.ts";
import type { ProviderContext } from "./node.ts";
import { makeTextLayers, type TakumiModule } from "./takumi.ts";
import { captionBand } from "./takumi-layout.ts";
import { providerContext, providerOf } from "./test/context.ts";
import { type FakeFfmpeg, fakeFfmpeg, fakeTakumi, missingTakumi } from "./test/takumi.ts";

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
	const captions = draftTextWith({
		groups: [{ start: 0, end: 1, text: "Hello", words: [{ text: "Hello", start: 0, end: 0.5 }] }],
		hook: undefined,
	});
	const job = (text: DraftText | undefined) => ({
		cwd: tempDir(),
		beats: [{ start: 0, end: 1, image: "a.jpg", motion: DEFAULT_MOTION }],
		audio: undefined,
		text,
		output: "out.mp4",
	});

	/**
	 * The renderer for `render.text`, with an ffmpeg that records its arguments and succeeds, and
	 * the given Takumi (by default, one this machine has no build of).
	 */
	const rendererWith = (
		text: "ass" | "takumi",
		takumi: () => Promise<TakumiModule> = missingTakumi,
		piped: FakeFfmpeg = fakeFfmpeg(),
		stderr = "",
	) => {
		const calls: Array<ReadonlyArray<string>> = [];
		const ctx = providerContext({
			config: { render: { text } },
			run: async (_tool, args) => {
				calls.push(args);
				return { code: 0, stdout: "", stderr };
			},
			startPiped: piped.start,
		});
		const renderer = Effect.runSync(
			Effect.map(makeTextLayers(takumi), (layers) =>
				makeRenderer(ctx, text, layers, sharedShippedFonts),
			),
		);
		return { renderer, calls, piped };
	};

	/** Bytes of `frames` pictures of the text band for `text`. */
	const layerBytes = (text: DraftText, frames: number) => {
		const band = captionBand(text.layout, text.style);
		return frames * FRAME.width * band.height * 4;
	};

	it("should burn in captions from a captions.ass written beside the post", async () => {
		// GIVEN the ass renderer and a job with a caption
		const { renderer, calls } = rendererWith("ass");
		const draft = job(captions);

		// WHEN it renders
		await Effect.runPromise(renderer.render(draft));

		// THEN captions.ass is written in the post folder, naming the font libass matches
		expect(readFileSync(join(draft.cwd, "captions.ass"), "utf8")).toContain(
			"Style: Caption,Inter,",
		);
		// AND ffmpeg burns it in with the caption family's files from the cache, never a system font
		const filter = calls[0]?.join(" ") ?? "";
		expect(filter).toMatch(
			/subtitles=filename=captions\.ass:fontsdir=\S+fonts\W+[0-9a-f]{16}\[vout\]/,
		);
	});

	it("should draw nothing over the beats when there are no captions and no hook", async () => {
		// GIVEN a job whose text is empty, as for music with no hook, with Takumi chosen
		const takumi = fakeTakumi();
		const { renderer, calls } = rendererWith("takumi", takumi.load);
		const draft = job({ ...captions, groups: [], hook: "  " });

		// WHEN it renders
		await Effect.runPromise(renderer.render(draft));

		// THEN ffmpeg runs without a text layer, and Takumi draws nothing
		expect(calls[0]?.join(" ")).toContain("[vcat]null[vout]");
		expect(takumi.drawn.count).toBe(0);
	});

	it("should pipe exactly the draft's frames into ffmpeg, drawing each text state once", async () => {
		// GIVEN Takumi and a 1 s job with one caption
		const takumi = fakeTakumi();
		const { renderer, piped } = rendererWith("takumi", takumi.load);

		// WHEN it renders
		await Effect.runPromise(renderer.render(job(captions)));

		// THEN ffmpeg reads 30 frames of the band from its stdin, blended over the beats
		expect(piped.runs[0]?.bytes).toBe(layerBytes(captions, 30));
		expect(piped.runs[0]?.args.join(" ")).toContain("-i pipe:0");
		expect(piped.runs[0]?.args.join(" ")).toContain("overlay=x=0:y=");
		// AND Takumi drew the pop-in frames and the settled caption, not every frame
		expect(takumi.drawn.count).toBe(5);
	});

	it("should succeed when ffmpeg ends before reading every frame, as -shortest does", async () => {
		// GIVEN an ffmpeg that stops reading after 10 frames and exits 0
		const piped = fakeFfmpeg({ readBytes: layerBytes(captions, 10) });
		const { renderer } = rendererWith("takumi", fakeTakumi().load, piped);

		// WHEN it renders
		// THEN the render succeeds
		await Effect.runPromise(renderer.render(job(captions)));
		expect(piped.runs[0]?.stopped).toBe(false);
	});

	it("should fail and stop ffmpeg when Takumi stops drawing part-way", async () => {
		// GIVEN a Takumi that fails on its third picture
		const { renderer, piped } = rendererWith("takumi", fakeTakumi({ failAt: 3 }).load);

		// WHEN it renders
		const error = await Effect.runPromise(Effect.flip(renderer.render(job(captions))));

		// THEN it fails, and ffmpeg was stopped rather than left to finish a draft without text
		expect(error.code).toBe("failed");
		expect(error.message).toContain("glyph cache poisoned");
		expect(piped.runs[0]?.stopped).toBe(true);
	});

	it("should fail when Takumi draws a picture of the wrong size", async () => {
		// GIVEN a Takumi whose pictures are a byte short
		const { renderer, piped } = rendererWith("takumi", fakeTakumi({ wrongSize: true }).load);

		// WHEN it renders
		const error = await Effect.runPromise(Effect.flip(renderer.render(job(captions))));

		// THEN it fails before writing anything that would shift every later frame
		expect(error.code).toBe("failed");
		expect(piped.runs[0]?.bytes).toBe(0);
	});

	it("should fail with ffmpeg's own words when it exits with an error", async () => {
		// GIVEN an ffmpeg that exits 1 with a reason
		const piped = fakeFfmpeg({ code: 1, stderr: "frame=1\nNo space left on device\n" });
		const { renderer } = rendererWith("takumi", fakeTakumi().load, piped);

		// WHEN it renders
		const error = await Effect.runPromise(Effect.flip(renderer.render(job(captions))));

		// THEN the error carries the reason
		expect(error.code).toBe("failed");
		expect(error.message).toContain("No space left on device");
	});

	it("should fail with the fix for text when Takumi doesn't load, and still render jobs without text", async () => {
		// GIVEN render.text set to takumi on a machine without a Takumi build
		const { renderer, calls } = rendererWith("takumi");

		// WHEN a job with captions and a job without text render
		const error = await Effect.runPromise(Effect.flip(renderer.render(job(captions))));
		await Effect.runPromise(renderer.render(job(undefined)));

		// THEN the one with captions fails as a missing tool, saying to use ass
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain('"ass"');
		// AND the one without text renders, as CapCut clips do
		expect(calls).toHaveLength(1);
		// AND doctor fails on it
		const checks = await Effect.runPromise(renderer.checks);
		expect(checks.find((row) => row.name === "takumi")).toMatchObject({
			status: "fail",
			code: "missing-tool",
		});
	});

	it("should only warn in doctor about a missing Takumi while captions use ASS", async () => {
		// GIVEN render.text left at ass on a machine without a Takumi build
		const { renderer } = rendererWith("ass");

		// WHEN doctor checks it
		const checks = await Effect.runPromise(renderer.checks);

		// THEN it's a warning naming what can't be drawn
		const takumi = checks.find((row) => row.name === "takumi");
		expect(takumi?.status).toBe("warn");
		expect(takumi?.detail).toContain("slides, covers and previews");
	});

	it("should pass doctor's ASS fonts row only when libass picked the brand's file", async () => {
		// GIVEN libass logging that it drew Inter from its folder, then from a system font
		const fromFolder = "fontselect: (Inter, 700, 0) -> Inter-Bold, 0, Inter-Bold";
		const fromSystem =
			"fontselect: (Inter, 700, 0) -> /System/Library/Fonts/Helvetica.ttc, -1, Helvetica";

		// WHEN doctor checks each with render.text ass
		const ok = await Effect.runPromise(
			rendererWith("ass", missingTakumi, fakeFfmpeg(), fromFolder).renderer.checks,
		);
		const system = await Effect.runPromise(
			rendererWith("ass", missingTakumi, fakeFfmpeg(), fromSystem).renderer.checks,
		);

		// THEN the first is ok, and the second fails naming the system font
		expect(ok.find((row) => row.name === "ass fonts")?.status).toBe("ok");
		const failing = system.find((row) => row.name === "ass fonts");
		expect(failing).toMatchObject({ status: "fail", code: "missing-tool" });
		expect(failing?.detail).toContain("Helvetica.ttc");
	});

	it("should pass doctor's ASS fonts row from a log with Windows line endings", async () => {
		// GIVEN libass on Windows, whose ffmpeg ends each log line with \r\n
		const log = "[Parsed_subtitles_0] fontselect: (Inter, 700, 0) -> Inter-Bold, 0, Inter-Bold\r\n";

		// WHEN doctor checks it with render.text ass
		const checks = await Effect.runPromise(
			rendererWith("ass", missingTakumi, fakeFfmpeg(), log).renderer.checks,
		);

		// THEN the row is ok: the font was read from its folder
		expect(checks.find((row) => row.name === "ass fonts")?.status).toBe("ok");
	});

	it("should report Takumi as working in doctor when it loads", async () => {
		// GIVEN a machine with Takumi
		const { renderer } = rendererWith("ass", fakeTakumi().load);

		// WHEN doctor checks it
		// THEN the row is ok
		const checks = await Effect.runPromise(renderer.checks);
		expect(checks.find((row) => row.name === "takumi")?.status).toBe("ok");
	});

	it("should draw the CapCut overlay as ProRes 4444 from the same frames", async () => {
		// GIVEN Takumi
		const { renderer, piped } = rendererWith("takumi", fakeTakumi().load);

		// WHEN a 30-frame overlay is drawn
		await Effect.runPromise(
			renderer.renderOverlay({ cwd: tempDir(), text: captions, frames: 30, output: "o.mov" }),
		);

		// THEN ffmpeg reads 30 frames and writes them with transparency
		expect(piped.runs[0]?.bytes).toBe(layerBytes(captions, 30));
		expect(piped.runs[0]?.args.join(" ")).toContain("-profile:v 4444");
	});
});

describe("doctor's ffmpeg and ffprobe rows", () => {
	/** ffmpeg 9 as Homebrew builds it: it runs, with no subtitles filter. */
	const homebrewFfmpeg: ProviderContext["run"] = async (_file, args) => ({
		code: 0,
		stdout: args.includes("-filters") ? " ... overlay  VV->V  Overlay\n" : "ffmpeg version 9.0.2\n",
		stderr: "",
	});

	const rowsWith = async (overrides: Parameters<typeof providerContext>[0]) => {
		const tools = await providerOf(MediaTools, ffmpegLayer, providerContext(overrides));
		return Effect.runPromise(tools.checks);
	};

	it("should block an ffmpeg without libass while ASS draws the captions", async () => {
		// GIVEN Homebrew's ffmpeg and the default render.text
		// WHEN doctor checks it
		const rows = await rowsWith({ run: homebrewFfmpeg });

		// THEN the ffmpeg row fails, offering ffmpeg-full or Takumi
		const ffmpeg = rows.find((row) => row.name === "ffmpeg");
		expect(ffmpeg?.status).toBe("fail");
		expect(ffmpeg?.fix).toContain("brew install ffmpeg-full");
		expect(ffmpeg?.fix).toContain('render.text to "takumi"');
	});

	it("should only warn about an ffmpeg without libass while Takumi draws the captions", async () => {
		// GIVEN Homebrew's ffmpeg and render.text takumi
		// WHEN doctor checks it
		const rows = await rowsWith({ run: homebrewFfmpeg, config: { render: { text: "takumi" } } });

		// THEN the ffmpeg row warns, saying it's fine for now
		expect(rows.find((row) => row.name === "ffmpeg")).toMatchObject({
			status: "warn",
			detail: expect.stringContaining("fine while Takumi draws the text"),
		});
	});

	it("should fail a tools.ffmpeg that isn't an absolute path without running it", async () => {
		// GIVEN tools.ffmpeg set to a bare name, which PATH would still find
		const ran: Array<string> = [];
		const run: ProviderContext["run"] = async (file, args) => {
			ran.push(`${file} ${args.join(" ")}`);
			return { code: 0, stdout: "ffmpeg version 9\n", stderr: "" };
		};
		const tool = (name: "ffmpeg" | "ffprobe" | "ffplay") =>
			name === "ffmpeg"
				? {
						path: "ffmpeg",
						from: "tools.ffmpeg" as const,
						problem: '"ffmpeg" isn\'t an absolute path',
					}
				: { path: name, from: "PATH" as const };

		// WHEN doctor checks it
		const rows = await rowsWith({ run, tool });

		// THEN the ffmpeg row fails naming the setting, and ffmpeg's version was never asked
		expect(rows.find((row) => row.name === "ffmpeg")).toMatchObject({
			status: "fail",
			detail: '"ffmpeg" isn\'t an absolute path (set by tools.ffmpeg)',
		});
		expect(ran.some((line) => line.startsWith("ffmpeg -hide_banner -version"))).toBe(false);
	});

	it("should call an ffmpeg that starts and fails broken, not missing", async () => {
		// GIVEN an ffmpeg on PATH that an upgrade left without a library
		const run: ProviderContext["run"] = async () => ({
			code: 134,
			stdout: "",
			stderr: "dyld[1]: Library not loaded: libx264.164.dylib\n",
		});

		// WHEN doctor checks it
		const rows = await rowsWith({ run });

		// THEN the row says it's there but failed, with its own words, and asks to reinstall it
		const ffmpeg = rows.find((row) => row.name === "ffmpeg");
		expect(ffmpeg?.status).toBe("fail");
		expect(ffmpeg?.detail).toBe(
			"on PATH is there but exited 134: dyld[1]: Library not loaded: libx264.164.dylib",
		);
		expect(ffmpeg?.fix).toMatch(/^Reinstall it/);
	});

	it("should name the program it ran and the setting it came from", async () => {
		// GIVEN tools.ffmpeg naming Homebrew's keg, with ffprobe beside it
		const keg = "/opt/homebrew/opt/ffmpeg-full/bin";
		const tool = (name: "ffmpeg" | "ffprobe" | "ffplay") =>
			name === "ffmpeg"
				? { path: `${keg}/ffmpeg`, from: "tools.ffmpeg" as const }
				: { path: `${keg}/${name}`, from: "beside tools.ffmpeg" as const };
		const withLibass: ProviderContext["run"] = async (_file, args) => ({
			code: 0,
			stdout: args.includes("-filters") ? " .. subtitles  V->V  Render\n" : "ffmpeg version 9\n",
			stderr: "",
		});

		// WHEN doctor checks it
		const rows = await rowsWith({ run: withLibass, tool });

		// THEN each row names its path and where it came from
		expect(rows.find((row) => row.name === "ffmpeg")?.detail).toBe(
			`ffmpeg version 9 (${keg}/ffmpeg, from tools.ffmpeg)`,
		);
		expect(rows.find((row) => row.name === "ffprobe")?.detail).toBe(
			`ffmpeg version 9 (${keg}/ffprobe, from beside tools.ffmpeg)`,
		);
	});
});
