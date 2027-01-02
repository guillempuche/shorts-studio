// Previews against the draft: a still drawn by `Renderer.still` should be the draft's own frame,
// with both text renderers, for an image moving and for a clip. Records how far apart they are.
// pnpm test:integration (needs an ffmpeg with libass, and Takumi).

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { motionAt } from "@shorts-studio/domain/render/numbers";
import type { CaptionGroup } from "@shorts-studio/domain/story/caption-groups";
import type { Motion } from "@shorts-studio/domain/story/numbers";
import { FRAME, withEnv } from "@shorts-studio/manifest";
import { tempDir } from "@shorts-studio/manifest/test";
import { type DraftText, Renderer, type StillPicture } from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { ffmpegRendererLayer } from "./ffmpeg.ts";
import { providerContext } from "./test/context.ts";
import { realDraftText } from "./test/draft-text.ts";

/** A zoom that's moving on every frame, so a frame off by one would show. */
const MOTION: Motion = { type: "push-slow", ratePctPerSec: 4 };
const SECONDS = 3;

const ffmpeg = (args: ReadonlyArray<string>, cwd: string) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd });

const caption = (start: number, end: number, text: string): CaptionGroup => ({
	start,
	end,
	text,
	words: text
		.split(" ")
		.map((word, i) => ({ text: word, start: start + i * 0.2, end: start + i * 0.2 + 0.15 })),
});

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

/** The draft's text: two captions and a hook, in the shipped font. */
const draftText = (): Promise<DraftText> =>
	realDraftText(providerContext(), {
		groups: [caption(0.1, 1.4, "Preview the frame"), caption(1.5, 2.9, "exactly as drawn")],
		hook: "Every frame matches",
	});

/** Frame `frame` of `video` as a PNG in `dir`. */
const frameOf = (dir: string, video: string, frame: number, name: string) => {
	ffmpeg(
		["-i", video, "-vf", `select=eq(n\\,${frame})`, "-frames:v", "1", "-update", "1", name],
		dir,
	);
	return join(dir, name);
};

/** The mean and the largest difference of two pictures' luma, 0–255. */
const difference = (a: string, b: string): { readonly mean: number; readonly max: number } => {
	const [mean, max] = execFileSync(
		"ffprobe",
		[
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`movie=${a}[a];movie=${b}[b];[a][b]blend=all_mode=difference,signalstats`,
			"-show_entries",
			"frame_tags=lavfi.signalstats.YAVG,lavfi.signalstats.YMAX",
			"-of",
			"csv=p=0",
		],
		{ encoding: "utf8" },
	)
		.trim()
		.split(",")
		.map(Number);
	return { mean: mean ?? Number.NaN, max: max ?? Number.NaN };
};

const FRAMES = [0, 10, 40, 59, 89] as const;

describe.each(["ass", "takumi"] as const)("a %s preview", (textRenderer) => {
	it("should be the draft's own frame for a moving image, in under a second", async () => {
		// GIVEN a draft of one moving test pattern with captions and a hook
		const dir = tempDir();
		ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1344x2400", "-frames:v", "1", "image.png"], dir);
		const renderer = await rendererFor(textRenderer);
		const text = await draftText();
		await Effect.runPromise(
			renderer.render({
				cwd: dir,
				beats: [{ start: 0, end: SECONDS, image: "image.png", motion: MOTION }],
				audio: undefined,
				text,
				output: "draft.mp4",
			}),
		);

		// WHEN frames along it are previewed at full size
		const frames = SECONDS * FRAME.fps;
		const results = [];
		for (const frame of FRAMES) {
			const picture: StillPicture = {
				kind: "image",
				file: join(dir, "image.png"),
				view: motionAt(MOTION, frame, frames),
			};
			const started = performance.now();
			const output = join(dir, `preview-${frame}.png`);
			await Effect.runPromise(renderer.still({ picture, frame, text, width: FRAME.width, output }));
			const ms = performance.now() - started;
			results.push({
				frame,
				ms,
				...difference(output, frameOf(dir, "draft.mp4", frame, `draft-${frame}.png`)),
			});
		}

		// THEN each is drawn in under a second, and matches the draft's frame but for scaling noise
		console.log(`${textRenderer} image previews vs draft:`, JSON.stringify(results));
		for (const result of results) {
			expect(result.ms).toBeLessThan(1000);
			expect(result.mean).toBeLessThan(3);
		}
		// AND it's closer to its own frame than to the next one, so a frame off would show
		const offByOne = difference(
			join(dir, "preview-59.png"),
			frameOf(dir, "draft.mp4", 60, "draft-60.png"),
		);
		console.log(`${textRenderer} preview 59 vs draft frame 60:`, JSON.stringify(offByOne));
		expect(offByOne.mean).toBeGreaterThan((results.find((r) => r.frame === 59)?.mean ?? 0) * 1.5);
	});

	it("should be the draft's own frame for a clip beat", async () => {
		// GIVEN a draft of one clip beat, its frames numbered, with captions
		const dir = tempDir();
		ffmpeg(
			[
				"-f",
				"lavfi",
				"-i",
				`testsrc2=s=1200x2000:r=${FRAME.fps}:d=${SECONDS}`,
				"-pix_fmt",
				"yuv420p",
				"clip.mp4",
			],
			dir,
		);
		const renderer = await rendererFor(textRenderer);
		const text = await draftText();
		const focus = { x: 0.3, y: 0.7 };
		await Effect.runPromise(
			renderer.render({
				cwd: dir,
				beats: [
					{ start: 0, end: SECONDS, clip: { file: "clip.mp4", focus, sound: "mute", hold: false } },
				],
				audio: undefined,
				text,
				output: "draft.mp4",
			}),
		);

		// WHEN frames along it are previewed
		const results = [];
		for (const frame of FRAMES) {
			const picture: StillPicture = {
				kind: "clip",
				file: join(dir, "clip.mp4"),
				second: frame / FRAME.fps,
				focus,
			};
			const output = join(dir, `preview-${frame}.png`);
			await Effect.runPromise(renderer.still({ picture, frame, text, width: FRAME.width, output }));
			results.push({
				frame,
				...difference(output, frameOf(dir, "draft.mp4", frame, `draft-${frame}.png`)),
			});
		}

		// THEN each matches the draft's frame, so the clip's frame is the same one
		console.log(`${textRenderer} clip previews vs draft:`, JSON.stringify(results));
		for (const result of results) expect(result.mean).toBeLessThan(3);
	});
});

describe("a photo that isn't 9:16", () => {
	it("should keep its shape and show the same part in the draft and in a preview", async () => {
		// GIVEN a 1600×1200 photo with a 400×400 white square 200 px from its left, and a focus there
		const dir = tempDir();
		const square = "drawbox=x=200:y=400:w=400:h=400:c=white:t=fill";
		ffmpeg(
			["-f", "lavfi", "-i", "color=c=black:s=1600x1200", "-vf", square, "-frames:v", "1", "p.png"],
			dir,
		);
		const focus = { x: 0.1, y: 0.5 };
		const still: Motion = { type: "hold", ratePctPerSec: 0 };
		const renderer = await rendererFor("ass");
		await Effect.runPromise(
			renderer.render({
				cwd: dir,
				beats: [{ start: 0, end: 1, image: "p.png", focus, motion: still }],
				audio: undefined,
				text: undefined,
				output: "draft.mp4",
			}),
		);
		const preview = join(dir, "preview.png");
		await Effect.runPromise(
			renderer.still({
				picture: {
					kind: "image",
					file: join(dir, "p.png"),
					focus,
					view: motionAt(still, 0, FRAME.fps),
				},
				frame: 0,
				text: undefined,
				width: FRAME.width,
				output: preview,
			}),
		);

		// WHEN the white square is measured in the draft's first frame
		const draft = frameOf(dir, "draft.mp4", 0, "draft-0.png");
		const pixels = execFileSync(
			"ffmpeg",
			["-v", "error", "-i", draft, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
			{ maxBuffer: 1 << 24 },
		);
		const white = (at: number) => (pixels[at] ?? 0) > 128;
		const middle = FRAME.height / 2;
		const columns = Array.from({ length: FRAME.width }, (_, x) => x).filter((x) =>
			white(middle * FRAME.width + x),
		);
		const rows = Array.from({ length: FRAME.height }, (_, y) => y).filter((y) =>
			white(y * FRAME.width + (columns[10] ?? 0)),
		);

		// THEN it's still a square, 1.6 times larger, where the focus puts it
		expect(Math.abs(columns.length - 640)).toBeLessThanOrEqual(4);
		expect(Math.abs(rows.length - 640)).toBeLessThanOrEqual(4);
		expect(Math.abs((columns[0] ?? 0) - 1.6 * (200 - 92))).toBeLessThanOrEqual(4);
		// AND the preview is the same picture
		expect(difference(preview, draft).mean).toBeLessThan(3);
	}, 60_000);
});
