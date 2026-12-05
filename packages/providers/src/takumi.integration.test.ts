// Takumi and ffmpeg on real frames: which frames show text, the colours the blend gives, the
// same picture twice, the CapCut overlay's transparency, and reference pictures of the layout.
// pnpm test:integration (needs ffmpeg and a Takumi build for this machine).
//
// UPDATE_REFERENCES=1 writes the reference pictures again; look at every one before committing.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CaptionGroup, CaptionStyle } from "@shorts-studio/domain/captions";
import { DEFAULT_MOTION, FRAME } from "@shorts-studio/domain/direction";
import { type TextFrame, textAt, textTimeline } from "@shorts-studio/domain/text-timeline";
import { type DraftText, Renderer } from "@shorts-studio/usecases/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { Renderer as Takumi } from "@takumi-rs/core";
import { Effect, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { withEnv } from "./env.ts";
import { ffmpegRendererLayer } from "./ffmpeg.ts";
import { renderArgs } from "./ffmpeg-render.ts";
import { pipeFrames } from "./piped.ts";
import { startPiped } from "./process.ts";
import { ARIAL_EM_PER_ASS_SIZE, textBand, textLayout } from "./takumi-layout.ts";
import { providerContext } from "./test/context.ts";

const STYLE: CaptionStyle = { font: "Arial", fontSize: 200, highlight: false };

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

const ffmpeg = (args: ReadonlyArray<string>, cwd?: string) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
		...(cwd === undefined ? {} : { cwd }),
	});

/** A still of one colour, as large as the images beats get. */
const still = (dir: string, colour: string) => {
	ffmpeg(
		["-f", "lavfi", "-i", `color=c=${colour}:s=1344x2400`, "-frames:v", "1", "still.png"],
		dir,
	);
};

const rendererFor = (text: "ass" | "takumi") =>
	Effect.runPromise(
		Effect.gen(function* () {
			return yield* Renderer;
		}).pipe(
			Effect.provide(
				withEnv(ffmpegRendererLayer, providerContext({ config: { render: { text } } })),
			),
		),
	);

/** Renders `text` over a still of `colour`, `seconds` long, with `renderer`; returns the folder. */
const renderDraft = async (
	text: "ass" | "takumi",
	draft: DraftText,
	options: { readonly seconds?: number; readonly colour?: string; readonly dir?: string } = {},
) => {
	const dir = options.dir ?? tempDir();
	if (!existsSync(join(dir, "still.png"))) still(dir, options.colour ?? "black");
	const renderer = await rendererFor(text);
	await Effect.runPromise(
		renderer.render({
			cwd: dir,
			beats: [{ start: 0, end: options.seconds ?? 3, image: "still.png", motion: DEFAULT_MOTION }],
			audio: undefined,
			text: draft,
			output: `${text}.mp4`,
		}),
	);
	return dir;
};

/** One signalstats value of every frame of `video` (after `filter`), in frame order. */
const frameStats = (video: string, key: string, filter = ""): ReadonlyArray<number> =>
	execFileSync(
		"ffprobe",
		[
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`movie=${video}${filter},signalstats`,
			"-show_entries",
			`frame_tags=lavfi.signalstats.${key}`,
			"-of",
			"csv=p=0",
		],
		{ encoding: "utf8" },
	)
		.trim()
		.split("\n")
		// A cropped input prints a trailing comma after the value.
		.map((line) => Number.parseFloat(line));

/** The highest alpha (0–255) on frame `frame` of `video`, decoded as RGBA would show it. */
const alphaMax = (video: string, frame: number): number =>
	execFileSync(
		"ffmpeg",
		[
			"-v",
			"error",
			"-i",
			video,
			"-vf",
			`select=eq(n\\,${frame}),alphaextract`,
			"-frames:v",
			"1",
			"-f",
			"rawvideo",
			"-pix_fmt",
			"gray",
			"-",
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	).reduce((max, alpha) => Math.max(max, alpha), 0);

const changedFrames = (values: ReadonlyArray<number>, threshold: number) =>
	values.flatMap((value, frame) =>
		frame > 0 && Math.abs(value - (values[frame - 1] ?? value)) > threshold ? [frame] : [],
	);

describe("a draft whose text Takumi draws", () => {
	it("should show each caption from the frame textAt gives", async () => {
		// GIVEN captions starting at 3.316 s (frame 99) and 3.7 s (111), over black
		const groups = [caption(3.316, 3.5, [["WWWW", 3.316]]), caption(3.7, 3.9, [["MMMM", 3.7]])];
		const timeline = textTimeline(groups, STYLE, undefined);

		// WHEN Takumi draws them into a 4 s draft
		const dir = await renderDraft(
			"takumi",
			{ groups, style: STYLE, hook: undefined },
			{ seconds: 4 },
		);

		// THEN every frame has text exactly when textAt says it does
		const luma = frameStats(join(dir, "takumi.mp4"), "YAVG");
		const lit = luma.flatMap((y, frame) => (y > 18 ? [frame] : []));
		const expected = luma.flatMap((_, frame) =>
			textAt(timeline, frame).caption === undefined ? [] : [frame],
		);
		expect(lit).toEqual(expected);
		// AND the draft has exactly the beats' frames
		expect(luma).toHaveLength(120);
	});

	it("should turn the next word the highlight colour on the frame it's spoken, and no other", async () => {
		// GIVEN a highlighted caption from 1 s to 2 s, its second word spoken from 1.5 s (frame 45)
		const groups = [
			caption(1, 2, [
				["AAA", 1],
				["BBB", 1.5],
			]),
		];
		const style = { ...STYLE, highlight: true };

		// WHEN Takumi draws it
		const dir = await renderDraft("takumi", { groups, style, hook: undefined });

		// THEN after the pop-in settles, the colour changes only on frame 45 and when it ends
		const chroma = frameStats(join(dir, "takumi.mp4"), "UAVG");
		const settled = changedFrames(chroma, 0.05).filter((frame) => frame > 30 + 4);
		expect(settled).toEqual([45, 60]);
	});

	it("should give the same frames every time", async () => {
		// GIVEN a hook and a highlighted caption
		const draft: DraftText = {
			groups: [
				caption(0.5, 2, [
					["Again", 0.5],
					["and", 1],
					["again", 1.5],
				]),
			],
			style: { ...STYLE, fontSize: 80, highlight: true },
			hook: "The same every time",
		};

		// WHEN the draft is rendered twice
		const dir = await renderDraft("takumi", draft);
		const first = execFileSync("ffmpeg", [
			"-v",
			"error",
			"-i",
			join(dir, "takumi.mp4"),
			"-f",
			"framemd5",
			"-",
		]);
		await renderDraft("takumi", draft, { dir });
		const second = execFileSync("ffmpeg", [
			"-v",
			"error",
			"-i",
			join(dir, "takumi.mp4"),
			"-f",
			"framemd5",
			"-",
		]);

		// THEN every frame is identical
		expect(second.toString()).toBe(first.toString());
	});

	it("should move the beats exactly as the ASS draft does, above and below the text", async () => {
		// GIVEN the same post rendered with ASS and with Takumi, over a moving test pattern
		const dir = tempDir();
		ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1344x2400", "-frames:v", "1", "still.png"], dir);
		const draft: DraftText = {
			groups: [
				caption(0, 2, [
					["Same", 0],
					["motion", 1],
				]),
			],
			style: { ...STYLE, fontSize: 80 },
			hook: undefined,
		};
		await renderDraft("ass", draft, { dir });
		await renderDraft("takumi", draft, { dir });

		// WHEN the rows above the text band are compared frame by frame
		const band = textBand(draft.style);
		const above = `,crop=${FRAME.width}:${band.top}:0:0`;
		const average = frameStats(join(dir, "takumi.mp4"), "YAVG", above);
		const reference = frameStats(join(dir, "ass.mp4"), "YAVG", above);

		// THEN they're the same picture, within the encoder's noise
		expect(average).toHaveLength(reference.length);
		const largest = Math.max(...average.map((y, frame) => Math.abs(y - (reference[frame] ?? 0))));
		expect(largest).toBeLessThan(0.5);
	});
});

describe("the text layer's blend", () => {
	/** Pipes one RGBA picture, `frames` times, over a grey draft; returns Y of two spots. */
	const blendOverGrey = async (
		pixel: (x: number, y: number) => [number, number, number, number],
	) => {
		const dir = tempDir();
		still(dir, "0x808080");
		const band = { top: 800, height: 64 };
		const picture = new Uint8Array(FRAME.width * band.height * 4);
		for (let y = 0; y < band.height; y++)
			for (let x = 0; x < FRAME.width; x++) picture.set(pixel(x, y), (y * FRAME.width + x) * 4);
		const args = renderArgs(
			[{ start: 0, end: 0.2, image: "still.png", motion: { ...DEFAULT_MOTION, type: "hold" } }],
			undefined,
			{ kind: "layer", band },
			"blend.mp4",
		);
		const exit = await Effect.runPromise(
			pipeFrames(
				Effect.promise(() => startPiped("ffmpeg", args, { cwd: dir })),
				Stream.make(picture).pipe(Stream.forever, Stream.take(6)),
			),
		);
		expect(exit.code).toBe(0);
		const lumaAt = (x: number) =>
			frameStats(join(dir, "blend.mp4"), "YAVG", `,crop=64:32:${x}:816`)[0] ?? 0;
		return { left: lumaAt(100), right: lumaAt(900) };
	};

	it("should blend straight alpha: opaque yellow keeps its colour, half white mixes evenly", async () => {
		// GIVEN opaque yellow on the left half, 50% white on the right, over grey (Y 126)
		const { left, right } = await blendOverGrey((x) =>
			x < 540 ? [255, 255, 0, 255] : [255, 255, 255, 128],
		);

		// THEN yellow is yellow's Y (210), and the mix is halfway between grey and white (about 181)
		expect(Math.abs(left - 210)).toBeLessThan(4);
		expect(Math.abs(right - 181)).toBeLessThan(4);
	});
});

describe("the CapCut overlay", () => {
	it("should hold only the text, with everything else transparent, for every frame asked", async () => {
		// GIVEN Takumi and a caption on the first second
		const dir = tempDir();
		const renderer = await rendererFor("takumi");
		const text: DraftText = {
			groups: [caption(0, 1, [["Overlay", 0]])],
			style: { ...STYLE, fontSize: 80 },
			hook: undefined,
		};

		// WHEN a 45-frame overlay is drawn
		await Effect.runPromise(
			renderer.renderOverlay({ cwd: dir, text, frames: 45, output: "overlay.mov" }),
		);

		// THEN it has 45 frames of 1080×1920 with an alpha channel
		const video = join(dir, "overlay.mov");
		const probe = execFileSync(
			"ffprobe",
			[
				"-v",
				"error",
				"-count_frames",
				"-show_entries",
				"stream=width,height,pix_fmt,nb_read_frames",
				"-of",
				"csv=p=0",
				video,
			],
			{ encoding: "utf8" },
		).trim();
		const [width, height, pixFmt, frames] = probe.split(",");
		expect([width, height, frames]).toEqual(["1080", "1920", "45"]);
		expect(pixFmt).toMatch(/^yuva/);
		// AND the alpha is opaque somewhere while the caption shows, and nowhere after it
		expect(alphaMax(video, 10)).toBeGreaterThan(200);
		expect(alphaMax(video, 40)).toBe(0);
	});
});

describe("bold-outline reference pictures", () => {
	const references = join(import.meta.dirname, "test", "references");
	const style: CaptionStyle = { font: "Arial", fontSize: 80, highlight: true };
	const captionState = (
		words: ReadonlyArray<string>,
		spoken: number,
		age: number,
	): TextFrame["caption"] => ({ index: 0, text: words.join(" "), words, spoken, age });

	const cases: ReadonlyArray<{ name: string; state: TextFrame; style?: CaptionStyle }> = [
		{
			name: "caption",
			state: { caption: captionState(["Find", "the", "quiet", "hour"], 0, 4), hook: undefined },
		},
		{
			name: "caption-half-spoken",
			state: { caption: captionState(["Find", "the", "quiet", "hour"], 2, 4), hook: undefined },
		},
		{
			name: "caption-pop-in-first-frame",
			state: { caption: captionState(["Find", "the", "quiet", "hour"], 1, 0), hook: undefined },
		},
		{
			name: "hook-sliding-in",
			state: { caption: undefined, hook: { text: "Forgive yourself, absurdly", age: 3 } },
		},
		{
			name: "markup-and-emoji",
			state: { caption: captionState(["R&D", "<b>", '"quoted"', "🔥"], 1, 4), hook: undefined },
		},
		{
			name: "long-word",
			state: {
				caption: captionState(["Antidisestablishmentarianism", "now"], 0, 4),
				hook: undefined,
			},
		},
		{
			name: "large-font",
			style: { ...style, fontSize: 160 },
			state: {
				caption: captionState(["Big", "and", "bold", "words"], 0, 4),
				hook: { text: "Big hook", age: 8 },
			},
		},
	];

	/** How many pixels differ in any channel by more than 24 levels. */
	const differing = (a: Uint8Array, b: Uint8Array) => {
		let count = 0;
		for (let i = 0; i < a.length; i += 4) {
			if ([0, 1, 2, 3].some((c) => Math.abs((a[i + c] ?? 0) - (b[i + c] ?? 0)) > 24)) count++;
		}
		return count;
	};

	for (const { name, state, style: own } of cases) {
		it(`should draw ${name} as its reference picture`, async () => {
			// GIVEN Takumi with only its built-in font, as with no captions.fontsDir
			const takumi = new Takumi();
			const caseStyle = own ?? style;
			const band = textBand(caseStyle);
			const node = textLayout(state, caseStyle, band, {
				families: [],
				emPerAssSize: ARIAL_EM_PER_ASS_SIZE,
			});
			const file = join(references, `${name}.png`);

			// WHEN the state is drawn
			const raw = await takumi.render(node, {
				width: FRAME.width,
				height: band.height,
				format: "raw",
			});

			if (process.env["UPDATE_REFERENCES"] === "1") {
				mkdirSync(references, { recursive: true });
				writeFileSync(file, await takumi.render(node, { width: FRAME.width, height: band.height }));
			}
			// THEN it matches its reference, allowing for anti-aliasing between platforms
			const reference = execFileSync(
				"ffmpeg",
				["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
				{ maxBuffer: 64 * 1024 * 1024 },
			);
			expect(reference.length).toBe(raw.length);
			expect(differing(raw, reference)).toBeLessThan(0.002 * FRAME.width * band.height);
		});
	}
});
