// The joined stills on real files: every frame the same as one looping input per beat gave, for
// generated and imported images, clips between them and captions over them; a long post's
// expressions parse; animated images and 1-frame beats get the right frame count.
// pnpm test:integration (needs ffmpeg-full: libass and libwebp).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRAME, framesOf, type MotionType } from "@shorts-studio/domain/manifest/numbers";
import type { ClipBeat, ImageBeat, RenderBeat } from "@shorts-studio/domain/render/numbers";
import type { Motion } from "@shorts-studio/domain/story/numbers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderArgs, type TextInput } from "./ffmpeg-render.ts";
import { movingStills } from "./ffmpeg-stills.ts";
import { legacyRenderArgs } from "./test/legacy-render.ts";

const ffmpeg = (args: ReadonlyArray<string>, cwd: string) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd });

/** One picture made by an ffmpeg source and filters, written as `name`. */
const picture = (dir: string, name: string, source: string, options: ReadonlyArray<string> = []) =>
	ffmpeg(["-f", "lavfi", "-i", source, "-frames:v", "1", ...options, name], dir);

/**
 * The hash of every frame a render's arguments give, in the draft's own pixel format and frame
 * rate: only the encoder is swapped, so frames ffmpeg drops or repeats for 30 fps still show.
 */
const frameHashes = (dir: string, args: ReadonlyArray<string>): ReadonlyArray<string> => {
	const graph = args.slice(0, args.indexOf("-map") + 2);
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

/** The hash of every decoded audio frame of a rendered file, its rate and channels, and its length. */
const audioOf = (dir: string, file: string) => {
	const hashes = execFileSync(
		"ffmpeg",
		["-v", "error", "-i", file, "-map", "0:a", "-f", "framemd5", "-"],
		{
			cwd: dir,
			encoding: "utf8",
		},
	)
		.split("\n")
		.filter((line) => line !== "" && !line.startsWith("#"))
		.map((line) => line.split(",").at(-1)?.trim() ?? "");
	const [rate, channels, seconds] = execFileSync(
		"ffprobe",
		[
			...["-v", "error", "-select_streams", "a:0"],
			...["-show_entries", "stream=sample_rate,channels,duration", "-of", "csv=p=0", file],
		],
		{ cwd: dir, encoding: "utf8" },
	)
		.trim()
		.split(",")
		.map(Number);
	return { hashes, format: { rate, channels }, seconds };
};

/**
 * Renders `beats` under a text layer whose frame k is a band of grey level `shade(k)`, and reads
 * back the band's mean level on each frame of the draft.
 */
const layerShades = (
	dir: string,
	render: typeof renderArgs,
	beats: ReadonlyArray<RenderBeat>,
	shade: (frame: number) => number,
): ReadonlyArray<number> => {
	const band = { top: 800, height: 16 };
	const frames = beats.reduce((sum, beat) => sum + framesOf(beat), 0);
	// One frame of the layer: the band in grey `level`, opaque.
	const frameOf = (level: number) =>
		Buffer.alloc(FRAME.width * band.height * 4, Uint8Array.of(level, level, level, 255));
	const layer = Buffer.concat(Array.from({ length: frames }, (_, k) => frameOf(shade(k))));
	execFileSync("ffmpeg", render(beats, undefined, { kind: "layer", band }, "layer.mp4"), {
		cwd: dir,
		input: layer,
	});
	const means = execFileSync(
		"ffmpeg",
		[
			...["-v", "error", "-i", "layer.mp4"],
			...["-vf", `crop=${FRAME.width}:${band.height}:0:${band.top},scale=1:1`],
			...["-f", "rawvideo", "-pix_fmt", "gray", "-"],
		],
		{ cwd: dir, maxBuffer: 1 << 24 },
	);
	return [...means];
};

const MOTIONS: ReadonlyArray<MotionType> = [
	"push-punch",
	"push-slow",
	"pull-back",
	"pan-left",
	"pan-right",
	"drift-up",
	"drift-down",
	"hold",
];

/**
 * Beats one after another from 0 s, each its part's `seconds` long: a clip where the part names
 * one, else an image moving the next way in `MOTIONS`.
 */
const beatsOf = (
	parts: ReadonlyArray<
		{ readonly seconds: number } & (
			| { readonly image: string }
			| { readonly clip: ClipBeat["clip"] }
		)
	>,
): ReadonlyArray<RenderBeat> => {
	let start = 0;
	return parts.map((part, k) => {
		const end = start + part.seconds;
		const motion: Motion = { type: MOTIONS[k % MOTIONS.length] ?? "hold", ratePctPerSec: 3 };
		const beat: ImageBeat | ClipBeat =
			"image" in part ? { start, end, image: part.image, motion } : { start, end, clip: part.clip };
		start = end;
		return beat;
	});
};

const NO_TEXT: TextInput = { kind: "none" };

let dir = "";

beforeAll(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "shorts-stills-")));
	const noise = (seed: number) =>
		`gradients=s=1344x2400:seed=${seed}:n=6,noise=alls=25:all_seed=${seed}`;
	// Generated images: JPEG at the generated size, as FAL returns them.
	for (const seed of [1, 2, 3]) picture(dir, `gen-${seed}.jpg`, noise(seed), ["-q:v", "2"]);
	// Imported images: other formats, sizes and pixel formats.
	picture(dir, "photo.jpg", "testsrc2=s=1200x1600", ["-q:v", "3"]);
	picture(dir, "screen.png", noise(4));
	picture(dir, "alpha.png", `${noise(5)},format=rgba,colorchannelmixer=aa=0.5`);
	picture(dir, "gray.png", `${noise(6)},format=gray`);
	picture(dir, "wide.webp", "smptehdbars=s=1440x2560");
	// Animated images, which a looping input refused.
	ffmpeg(
		["-f", "lavfi", "-i", "testsrc2=s=1344x2400:r=5:d=1", "-c:v", "libwebp_anim", "anim.webp"],
		dir,
	);
	ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1344x2400:r=5:d=1", "-plays", "0", "anim.apng"], dir);
	// A clip's working copy: 30 fps, 1080×1920, with a sound of its own.
	ffmpeg(
		[
			...["-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=2"],
			...["-f", "lavfi", "-i", "sine=f=660:d=2"],
			// Sound at another rate and layout than the post's mono 44.1 kHz audio, as a phone's is.
			...["-pix_fmt", "yuv420p", "-ar", "48000", "-ac", "2", "-shortest", "clip.mp4"],
		],
		dir,
	);
	ffmpeg(["-f", "lavfi", "-i", "sine=f=220:d=12", "audio.m4a"], dir);
	writeFileSync(
		join(dir, "captions.ass"),
		[
			"[Script Info]",
			"ScriptType: v4.00+",
			"PlayResX: 1080",
			"PlayResY: 1920",
			"",
			"[V4+ Styles]",
			"Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BorderStyle, Outline, Alignment",
			"Style: Default,Arial,90,&H00FFFFFF,&H00000000,1,6,2",
			"",
			"[Events]",
			"Format: Layer, Start, End, Style, Text",
			// One centisecond before their frames, as toAss writes them.
			"Dialogue: 0,0:00:00.19,0:00:02.99,Default,One joined stream",
		].join("\n"),
	);
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("joined stills on real files", () => {
	const clip = { file: "clip.mp4", focus: { x: 0.3, y: 0.5 }, sound: "mute", hold: false } as const;

	it.each([
		[
			"generated JPEGs",
			[1, 2, 3, 1].map((seed, k) => ({ seconds: 0.9 + k * 0.2, image: `gen-${seed}.jpg` })),
			NO_TEXT,
		],
		[
			"imported images of other formats and sizes",
			["photo.jpg", "screen.png", "alpha.png", "gray.png", "wide.webp", "gen-1.jpg"].map(
				(image) => ({ seconds: 0.7, image }),
			),
			NO_TEXT,
		],
		[
			"clips between images, one held, with captions and audio",
			[
				{ seconds: 1, image: "gen-1.jpg" },
				{ seconds: 0.8, clip },
				{ seconds: 1.2, image: "photo.jpg" },
				{ seconds: 0.6, image: "gen-2.jpg" },
				{ seconds: 2.5, clip: { ...clip, hold: true } },
				{ seconds: 0.9, image: "alpha.png" },
			],
			{ kind: "ass", file: "captions.ass", fontsDir: "." } as const,
		],
		["one image beat, as each CapCut clip", [{ seconds: 1.3, image: "gen-3.jpg" }], NO_TEXT],
	] as const)(
		"should give the very frames one looping input per beat gave: %s",
		(_, parts, text) => {
			// GIVEN a post's beats
			const beats = beatsOf(parts);
			const audio = text.kind === "ass" ? "audio.m4a" : undefined;

			// WHEN they're rendered as joined stills and as one looping input per beat
			const joined = frameHashes(dir, renderArgs(beats, audio, text, "out.mp4"));
			const looping = frameHashes(dir, legacyRenderArgs(beats, audio, text, "out.mp4"));

			// THEN every frame is the same, and there are as many as the beats have
			expect(joined).toHaveLength(beats.reduce((sum, beat) => sum + framesOf(beat), 0));
			expect(joined).toEqual(looping);
		},
		120_000,
	);

	it("should keep the post's audio with a clip's sound mixed in, to the video's end", () => {
		// GIVEN 6 s of beats, one a clip whose sound plays under the post's 12 s of audio
		const beats = beatsOf([
			{ seconds: 2, image: "gen-1.jpg" },
			{ seconds: 2, clip: { ...clip, sound: "under" } },
			{ seconds: 2, image: "gen-2.jpg" },
		]);

		// WHEN it's rendered with the audio cut to the video, and with -shortest as before
		execFileSync("ffmpeg", renderArgs(beats, "audio.m4a", NO_TEXT, "cut.mp4"), { cwd: dir });
		execFileSync("ffmpeg", legacyRenderArgs(beats, "audio.m4a", NO_TEXT, "shortest.mp4"), {
			cwd: dir,
		});
		const cut = audioOf(dir, "cut.mp4");
		const shortest = audioOf(dir, "shortest.mp4");

		// THEN every audio frame is the same but the last two: -shortest cut the last one short, and
		// the limiter, which looks 5 ms ahead, saw that cut from the one before
		expect(cut.hashes.slice(0, shortest.hashes.length - 2)).toEqual(shortest.hashes.slice(0, -2));
		// AND its rate and channels are the post's audio's, as before
		expect(cut.format).toEqual(shortest.format);
		// AND the audio lasts as long as the video
		expect(cut.seconds).toBeCloseTo(6, 2);
	}, 60_000);

	it("should draw the text layer's frame k on the draft's frame k, also right after a cut", () => {
		// GIVEN an image, a held clip, an image and a held clip of 101, 100, 101 and 100 frames,
		// whose cuts fall between whole microseconds, under a text layer whose every frame is 5 grey
		// levels from the one before
		const held = { ...clip, hold: true };
		const beats = beatsOf([
			{ seconds: 3.3667, image: "gen-1.jpg" },
			{ seconds: 3.3333, clip: held },
			{ seconds: 3.3667, image: "gen-2.jpg" },
			{ seconds: 3.3333, clip: held },
		]);
		const shade = (frame: number) => 30 + ((frame * 5) % 200);
		/** The frames that show the same text as the frame before them: a text frame shown late. */
		const late = (levels: ReadonlyArray<number>) =>
			levels.flatMap((level, k) => (k > 0 && level === levels[k - 1] ? [k] : []));

		// WHEN it's rendered as joined stills, and with one looping input per beat
		const joined = layerShades(dir, renderArgs, beats, shade);
		const looping = layerShades(dir, legacyRenderArgs, beats, shade);

		// THEN every frame of the joined stills shows its own text frame
		expect(joined).toHaveLength(402);
		expect(late(joined)).toEqual([]);
		// AND looping inputs, whose timestamps rounded down after a cut, showed some a frame late
		expect(late(looping)).toContain(101);
	}, 120_000);

	it("should give 1-frame beats in a row a frame each, which looping inputs stacked into one", () => {
		// GIVEN three 1-frame beats between two longer ones: 18 + 1 + 1 + 1 + 18 frames
		const beats = beatsOf(
			[0.6, 0.034, 0.033, 0.034, 0.6].map((seconds, k) => ({
				seconds,
				image: `gen-${(k % 3) + 1}.jpg`,
			})),
		);

		// WHEN they're rendered both ways
		const joined = frameHashes(dir, renderArgs(beats, undefined, NO_TEXT, "out.mp4"));
		const looping = frameHashes(dir, legacyRenderArgs(beats, undefined, NO_TEXT, "out.mp4"));

		// THEN the joined stills have all 39 frames, where looping inputs lost one
		expect(joined).toHaveLength(39);
		expect(looping).toHaveLength(38);
	}, 60_000);

	it.each(["anim.webp", "anim.apng"])(
		"should show only an animated image's first frame, so the beats after it keep theirs: %s",
		(image) => {
			// GIVEN an animated image between two stills, and the same post with a still in its place
			const withAnimation = beatsOf([
				{ seconds: 0.5, image: "gen-1.jpg" },
				{ seconds: 1, image },
				{ seconds: 0.5, image: "gen-2.jpg" },
			]);
			const withStill = beatsOf([
				{ seconds: 0.5, image: "gen-1.jpg" },
				{ seconds: 1, image: "gen-3.jpg" },
				{ seconds: 0.5, image: "gen-2.jpg" },
			]);

			// WHEN both are rendered
			const animated = frameHashes(dir, renderArgs(withAnimation, undefined, NO_TEXT, "out.mp4"));
			const still = frameHashes(dir, renderArgs(withStill, undefined, NO_TEXT, "out.mp4"));

			// THEN the post has its 60 frames, and the last beat's 15 are the same in both
			expect(animated).toHaveLength(60);
			expect(animated.slice(45)).toEqual(still.slice(45));
		},
		60_000,
	);

	it("should parse a long post's joined zoompan, past ffmpeg's ~97 nested ifs", () => {
		// GIVEN 150 image beats of 2 frames each, more than ffmpeg nests
		const beats = beatsOf(
			Array.from({ length: 150 }, () => ({ seconds: 2 / FRAME.fps, image: "gen-1.jpg" })),
		);
		const zoompan = movingStills(beats).find((filter) => filter.includes("zoompan")) ?? "";
		const expressions = /zoompan=[^[]*?fps=30/.exec(zoompan)?.[0] ?? "";

		// WHEN that zoompan moves 150 small stills
		const frames = frameHashes(dir, [
			"-f",
			"lavfi",
			"-i",
			"color=c=gray:s=208x370:r=30:d=5",
			"-filter_complex",
			`[0:v]${expressions.replace(`s=${FRAME.width}x${FRAME.height}`, "s=54x96")}[vout]`,
			"-map",
			"[vout]",
		]);

		// THEN ffmpeg takes it and makes every beat's frames
		expect(frames).toHaveLength(300);
	}, 60_000);
});
