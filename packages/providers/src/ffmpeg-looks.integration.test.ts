// A world's look on real files: a finish or a cut changes only its own frames, keeps every beat's
// frame count and start, blends by the weights it says in either colour range, renders the same
// twice, and a long post's trees parse.
// pnpm test:integration (needs ffmpeg).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import type { ClipBeat, ImageBeat, RenderBeat } from "@shorts-studio/domain/render/numbers";
import type { Motion } from "@shorts-studio/domain/story/numbers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderArgs } from "./ffmpeg-render.ts";

const ffmpeg = (args: ReadonlyArray<string>) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: dir });

/** The graph of a render's arguments, up to its video output. */
const graphOf = (args: ReadonlyArray<string>) => args.slice(0, args.indexOf("-map") + 2);

/** The hash of every frame `beats` render to, in the draft's pixel format and frame rate. */
const frameHashes = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<string> => {
	const graph = graphOf(renderArgs(beats, undefined, { kind: "none" }, "out.mp4"));
	const result = spawnSync(
		"ffmpeg",
		[...graph, "-an", "-pix_fmt", "yuv420p", "-r", String(FRAME.fps), "-f", "framemd5", "-"],
		{ cwd: dir, encoding: "utf8", maxBuffer: 1 << 26 },
	);
	if (result.status !== 0) throw new Error(result.stderr);
	return result.stdout
		.split("\n")
		.filter((line) => line !== "" && !line.startsWith("#"))
		.map((line) => line.split(",").at(-1)?.trim() ?? "");
};

/** The mean luma of a patch in the middle of every frame `beats` render to, through libx264. */
const lumaOf = (beats: ReadonlyArray<RenderBeat>): ReadonlyArray<number> => {
	execFileSync("ffmpeg", renderArgs(beats, undefined, { kind: "none" }, "luma.mp4"), { cwd: dir });
	const means = execFileSync(
		"ffmpeg",
		[
			...["-v", "error", "-i", "luma.mp4"],
			...["-vf", "crop=64:64:508:928,scale=1:1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
		],
		{ cwd: dir, maxBuffer: 1 << 24 },
	);
	return [...means];
};

/** Which of the frames differ between two renders, by index. */
const changedFrames = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
	a.flatMap((hash, k) => (hash === b[k] ? [] : [k]));

/** The frames `from` to `to`, both included. */
const span = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, k) => from + k);

const PUSH: Motion = { type: "push-slow", ratePctPerSec: 3 };
const PAN: Motion = { type: "pan-right", ratePctPerSec: 3 };
const HOLD: Motion = { type: "hold", ratePctPerSec: 0 };
const CLIP = { file: "clip.mp4", focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: false } as const;

/** A beat as given, without its place in time. */
type Part = Omit<ImageBeat, "start" | "end"> | Omit<ClipBeat, "start" | "end">;

/** 2 s beats in a row from 0 s, each as given. */
const inRow = (...parts: ReadonlyArray<Part>): ReadonlyArray<RenderBeat> =>
	parts.map((part, k) => ({ ...part, start: 2 * k, end: 2 * k + 2 }));

let dir = "";

beforeAll(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "shorts-looks-")));
	for (const seed of [1, 2, 3]) {
		ffmpeg([
			...["-f", "lavfi", "-i", `gradients=s=1344x2400:seed=${seed}:n=6`],
			...["-frames:v", "1", "-q:v", "2", `gen-${seed}.jpg`],
		]);
	}
	// Flat pictures, to read a blend's weights off its luma.
	for (const [name, colour] of [
		["dark", "0x202020"],
		["light", "0xe0e0e0"],
	]) {
		ffmpeg(["-f", "lavfi", "-i", `color=c=${colour}:s=1344x2400`, "-frames:v", "1", `${name}.png`]);
	}
	ffmpeg([
		...["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=3"],
		...["-pix_fmt", "yuv420p", "clip.mp4"],
	]);
	// A clip exactly as long as its beat, with nothing to play on under a crossfade.
	ffmpeg([
		...["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=2"],
		...["-pix_fmt", "yuv420p", "exact.mp4"],
	]);
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a world's look on real files", () => {
	it("should grade only its own beat's frames, leaving every other bit for bit", () => {
		// GIVEN three beats, the middle one in a faded world with glow and grain
		const plain = inRow(
			{ image: "gen-1.jpg", motion: PUSH },
			{ image: "gen-2.jpg", motion: PAN },
			{ image: "gen-3.jpg", motion: PUSH },
		);
		const finished = plain.map((beat, k) =>
			k === 1
				? { ...beat, finish: { grade: "faded", grain: "fine", glow: "soft" } as const }
				: beat,
		);

		// WHEN both render
		// THEN exactly the middle beat's 60 frames differ
		expect(changedFrames(frameHashes(plain), frameHashes(finished))).toEqual(span(60, 119));
	}, 120_000);

	it("should render the same grain twice", () => {
		// GIVEN a beat with heavy grain
		const beats = inRow({ image: "gen-1.jpg", motion: PUSH, finish: { grain: "heavy" } });

		// WHEN it renders twice
		// THEN every frame is the same
		expect(frameHashes(beats)).toEqual(frameHashes(beats));
	}, 60_000);

	it("should crossfade over the incoming beat's first 9 frames only, keeping every beat's frames", () => {
		// GIVEN a pan, a clip and a push, each crossfading into the next
		const hard = inRow(
			{ image: "gen-1.jpg", motion: PAN },
			{ clip: CLIP },
			{ image: "gen-2.jpg", motion: PUSH },
		);
		const crossfaded = hard.map((beat, k) =>
			k === 0 ? beat : { ...beat, cut: "crossfade" as const },
		);

		// WHEN both render
		const before = frameHashes(hard);
		const after = frameHashes(crossfaded);

		// THEN the draft keeps its 180 frames, and only frames 60–68 and 120–128 change
		expect(after).toHaveLength(180);
		expect(changedFrames(before, after)).toEqual([...span(60, 68), ...span(120, 128)]);
	}, 120_000);

	it("should hold a clip's last frame under a crossfade out when it has none left", () => {
		// GIVEN a clip exactly as long as its beat, then a beat crossfading in
		const beats = inRow(
			{ clip: { ...CLIP, file: "exact.mp4" } },
			{ image: "gen-1.jpg", motion: PUSH, cut: "crossfade" },
		);

		// WHEN it renders
		// THEN the draft still has its 120 frames
		expect(frameHashes(beats)).toHaveLength(120);
	}, 60_000);

	it("should dip to white over the outgoing beat's last 5 frames and the incoming beat's first 5", () => {
		// GIVEN two beats, the second dipping in
		const hard = inRow({ image: "gen-1.jpg", motion: PUSH }, { image: "gen-2.jpg", motion: PUSH });
		const dipped = hard.map((beat, k) => (k === 1 ? { ...beat, cut: "dip-white" as const } : beat));

		// WHEN both render
		// THEN only frames 55–64 change
		expect(changedFrames(frameHashes(hard), frameHashes(dipped))).toEqual(span(55, 64));
	}, 120_000);

	it.each([
		["images alone (full range)", { image: "dark.png", motion: HOLD }],
		["a clip before (limited range)", { clip: CLIP }],
	] as const)(
		"should blend a crossfade by its weights in a draft of %s",
		(_, first) => {
			// GIVEN a draft whose last two beats are flat dark then flat light, the light crossfading in
			const beats = inRow(
				first,
				{ image: "dark.png", motion: HOLD },
				{ image: "light.png", motion: HOLD, cut: "crossfade" },
			);

			// WHEN it renders through libx264
			const luma = lumaOf(beats);

			// THEN frame j of the window is (j + 1) / 10 of the way from dark to light, within a level
			const dark = luma[110] ?? 0;
			const light = luma[150] ?? 0;
			const weights = span(120, 128).map((k) => ((luma[k] ?? 0) - dark) / (light - dark));
			weights.forEach((weight, j) => {
				expect(weight).toBeCloseTo((j + 1) / 10, 1);
			});
		},
		120_000,
	);

	it("should parse a long post where every beat crossfades and worlds alternate", () => {
		// GIVEN 120 beats of 10 frames, each crossfading in, every other one graded and glowing
		const beats = Array.from(
			{ length: 120 },
			(_, k): RenderBeat => ({
				start: k / 3,
				end: (k + 1) / 3,
				image: "gen-1.jpg",
				motion: PUSH,
				cut: "crossfade",
				...(k % 2 === 0 ? { finish: { grade: "mono", glow: "soft" } as const } : {}),
			}),
		);
		const graph = graphOf(renderArgs(beats, undefined, { kind: "none" }, "out.mp4"));

		// WHEN ffmpeg sets up its graph and makes the first frame
		const result = spawnSync("ffmpeg", [...graph, "-frames:v", "1", "-f", "null", "-"], {
			cwd: dir,
			encoding: "utf8",
		});

		// THEN it takes every tree
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
	}, 120_000);
});
