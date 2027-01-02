// Clips on real files: phone-like video converted into working copies, and drafts that cut them
// frame for frame. pnpm test:integration (needs Nix's ffmpeg-full: libx265 and zscale).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { framesAvailable, workingSize } from "@shorts-studio/domain/clip";
import { DEFAULT_MOTION } from "@shorts-studio/domain/story/numbers";
import { ClipTools } from "@shorts-studio/kernel";
import { Renderer } from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ffmpegRendererLayer, peakOf } from "./ffmpeg.ts";
import { ffmpegClipLayer } from "./ffmpeg-clip.ts";
import { providerContext, providerOf } from "./test/context.ts";

const ffmpeg = (args: ReadonlyArray<string>) =>
	execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

const ffprobe = (args: ReadonlyArray<string>): string =>
	execFileSync("ffprobe", ["-v", "error", ...args], { encoding: "utf8" }).trim();

/** A 3 s test picture with a tone, made at `size` and `rate`, with extra output options. */
const sample = (
	dir: string,
	name: string,
	size: string,
	rate: number,
	options: ReadonlyArray<string> = [],
	filter = "null",
): string => {
	const file = join(dir, name);
	ffmpeg([
		"-f",
		"lavfi",
		"-i",
		`testsrc2=s=${size}:r=${rate}:d=3`,
		"-f",
		"lavfi",
		"-i",
		"sine=f=440:d=3",
		"-vf",
		filter,
		...options,
		"-c:a",
		"aac",
		"-shortest",
		file,
	]);
	return file;
};

/** HDR10-bit HEVC with the transfer `transfer` (arib-std-b67 for HLG, smpte2084 for PQ). */
const hdrSample = (dir: string, name: string, transfer: string) =>
	sample(
		dir,
		name,
		"1920x1080",
		60,
		[
			"-c:v",
			"libx265",
			"-x265-params",
			`log-level=error:colorprim=bt2020:transfer=${transfer}:colormatrix=bt2020nc`,
			"-color_primaries",
			"bt2020",
			"-color_trc",
			transfer,
			"-colorspace",
			"bt2020nc",
		],
		`zscale=tin=bt709:t=${transfer}:pin=bt709:p=bt2020:min=bt709:m=bt2020nc:r=tv:npl=100,format=yuv420p10le`,
	);

/** Made in each test: a provider's context lives only as long as its test. */
const clipTools = () => providerOf(ClipTools, ffmpegClipLayer, providerContext());

const streamOf = (file: string, entries: string): Record<string, string> =>
	Object.fromEntries(
		ffprobe(["-select_streams", "v:0", "-show_entries", entries, "-of", "default=nw=1", file])
			.split("\n")
			.map((line) => line.split("=") as [string, string]),
	);

describe("clips on real files", () => {
	let dir: string;
	const samples = {} as Record<
		"portrait" | "sixty" | "landscape" | "small" | "variable" | "turned" | "hlg" | "pq",
		string
	>;

	// One folder for the whole file: the samples are made once and shared by the tests.
	beforeAll(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "shorts-studio-clips-")));
		samples.portrait = sample(dir, "portrait.mp4", "1080x1920", 30);
		samples.sixty = sample(dir, "sixty.mp4", "1080x1920", 60);
		samples.landscape = sample(dir, "landscape.mp4", "1920x1080", 30);
		samples.small = sample(dir, "small.mp4", "720x1280", 30);
		samples.variable = sample(
			dir,
			"variable.mp4",
			"1080x1920",
			60,
			// Every 7th frame dropped, the rest a few ms off the grid; on the encoder's default 1/60
			// time base the jitter would round away, and the file would be steady 60 fps.
			["-fps_mode", "vfr", "-enc_time_base", "1/90000", "-video_track_timescale", "90000"],
			"select='not(eq(mod(n\\,7)\\,3))',settb=1/90000,setpts='PTS+0.004*sin(N)/TB'",
		);
		// A phone's portrait clip: stored landscape, shown turned a quarter.
		const stored = sample(dir, "stored.mp4", "1920x1080", 30);
		samples.turned = join(dir, "turned.mp4");
		ffmpeg(["-display_rotation", "90", "-i", stored, "-c", "copy", samples.turned]);
		samples.hlg = hdrSample(dir, "hlg.mp4", "arib-std-b67");
		samples.pq = hdrSample(dir, "pq.mp4", "smpte2084");
	}, 120_000);
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it.each([
		["portrait", 1080, 1920],
		["sixty", 1080, 1920],
		["landscape", 3414, 1920],
		["small", 1080, 1920],
		["variable", 1080, 1920],
		["turned", 1080, 1920],
		["hlg", 3414, 1920],
		["pq", 3414, 1920],
	] as const)(
		"should convert the %s clip to 30 fps SDR with room for the crop",
		async (name, width, height) => {
			// GIVEN a phone-like clip
			const input = samples[name];
			const tools = await clipTools();
			const probed = await Effect.runPromise(tools.probe(input));

			// WHEN it's converted from 0.5 s
			const output = join(dir, `${name}-copy.mp4`);
			const { frames } = await Effect.runPromise(tools.convert({ input, from: 0.5, output }));

			// THEN the copy is upright at the size workingSize gives, 30 fps steady, tagged BT.709
			expect(probed && workingSize(probed)).toMatchObject({ width, height });
			const stream = streamOf(
				output,
				"stream=width,height,avg_frame_rate,r_frame_rate,color_transfer,color_primaries,pix_fmt",
			);
			expect(stream).toMatchObject({
				width: String(width),
				height: String(height),
				avg_frame_rate: "30/1",
				color_transfer: "bt709",
				color_primaries: "bt709",
				pix_fmt: "yuv420p",
			});
			// AND it has the frames the probe promised from 0.5 s (75, or 74 for the variable clip,
			// whose jittered timestamps end it a few ms early), with no rotation or HDR side data left
			expect(probed && frames).toBe(probed && framesAvailable(probed.durationSec, 0.5));
			expect(frames).toBeGreaterThanOrEqual(74);
			expect(
				ffprobe([
					"-select_streams",
					"v:0",
					"-show_entries",
					"stream_side_data",
					"-of",
					"json",
					output,
				]),
			).not.toMatch(/Display Matrix|DOVI|Mastering/);
		},
		60_000,
	);

	it("should find no video in a still image or in audio", async () => {
		// GIVEN a PNG and an audio file
		const still = join(dir, "still.png");
		ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", still]);
		const tone = join(dir, "tone.m4a");
		ffmpeg(["-f", "lavfi", "-i", "sine=d=1", tone]);

		// WHEN they're probed
		// THEN neither is a clip
		const tools = await clipTools();
		expect(await Effect.runPromise(tools.probe(still))).toBeUndefined();
		expect(await Effect.runPromise(tools.probe(tone))).toBeUndefined();
	});

	it("should render image and clip beats for exactly their frames, with the clip's sound under", async () => {
		// GIVEN a working copy with sound, an image, and the post's audio
		const tools = await clipTools();
		const copy = join(dir, "draft-copy.mp4");
		await Effect.runPromise(tools.convert({ input: samples.portrait, from: 0, output: copy }));
		const image = join(dir, "beat.png");
		ffmpeg(["-f", "lavfi", "-i", "color=c=blue:s=1344x2400", "-frames:v", "1", image]);
		const voice = join(dir, "voice.m4a");
		ffmpeg(["-f", "lavfi", "-i", "sine=f=220:d=8", voice]);
		const renderer = await providerOf(Renderer, ffmpegRendererLayer, providerContext());

		// WHEN a draft of an image beat, a clip beat with sound and a held clip beat is rendered
		const clip = { file: copy, focus: { x: 0.5, y: 0.5 }, hold: false } as const;
		await Effect.runPromise(
			renderer.render({
				cwd: dir,
				beats: [
					{ start: 0, end: 1.234, image, motion: DEFAULT_MOTION },
					{ start: 1.234, end: 2.5, clip: { ...clip, sound: "under" } },
					{ start: 2.5, end: 6, clip: { ...clip, sound: "mute", hold: true } },
				],
				audio: voice,
				text: undefined,
				output: "draft.mp4",
			}),
		);

		// THEN it has round(6·30) = 180 frames: 37, 38 and 105, the last held past the clip's 90
		const draft = join(dir, "draft.mp4");
		expect(
			ffprobe([
				"-count_frames",
				"-select_streams",
				"v:0",
				"-show_entries",
				"stream=nb_read_frames",
				"-of",
				"csv=p=0",
				draft,
			]),
		).toBe("180");
		// AND the mix never clips
		const { stderr } = spawnSync(
			"ffmpeg",
			["-hide_banner", "-nostats", "-i", draft, "-vn", "-af", "volumedetect", "-f", "null", "-"],
			{ encoding: "utf8" },
		);
		expect(peakOf(stderr)).toBeLessThan(0);
	}, 60_000);
});

describe("slide pictures on real files", () => {
	let dir: string;
	beforeAll(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "shorts-studio-slides-")));
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	/** A JPEG of ffmpeg's test picture at `size`. */
	const jpeg = (name: string, size: string): string => {
		const file = join(dir, name);
		ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${size}`, "-frames:v", "1", "-q:v", "2", file]);
		return file;
	};

	/** `file` with an EXIF orientation of 6 (turn a quarter clockwise), as a phone saves it. */
	const turnedJpeg = (file: string): string => {
		const bytes = readFileSync(file);
		const orientation6 = [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0];
		const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, ...orientation6, 0, 0, 0, 0]);
		const body = Buffer.concat([Buffer.from("Exif\0\0", "binary"), tiff]);
		const length = body.length + 2;
		const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, length >> 8, length & 255]), body]);
		const turned = join(dir, "turned.jpg");
		writeFileSync(turned, Buffer.concat([bytes.subarray(0, 2), app1, bytes.subarray(2)]));
		return turned;
	};

	it("should turn a phone photo upright by its orientation", async () => {
		// GIVEN a 400×200 JPEG saved with orientation 6
		const input = turnedJpeg(jpeg("wide.jpg", "400x200"));

		// WHEN it becomes a slide's picture
		const tools = await clipTools();
		const size = await Effect.runPromise(tools.photo(input, join(dir, "upright.jpg")));

		// THEN it's 200×400, as it's shown
		expect(size).toEqual({ width: 200, height: 400 });
	}, 60_000);

	it("should shrink a panorama to 4096 px and refuse a cut-off file", async () => {
		// GIVEN a 6000×1000 panorama, and a JPEG with its last two thirds cut off
		const panorama = jpeg("panorama.jpg", "6000x1000");
		const whole = readFileSync(jpeg("whole.jpg", "1080x1920"));
		const cut = join(dir, "cut.jpg");
		writeFileSync(cut, whole.subarray(0, Math.floor(whole.length / 3)));
		const tools = await clipTools();

		// WHEN each becomes a slide's picture
		const shrunk = await Effect.runPromise(tools.photo(panorama, join(dir, "panorama-out.jpg")));
		const refused = await Effect.runPromise(
			Effect.flip(tools.photo(cut, join(dir, "cut-out.jpg"))),
		);

		// THEN the panorama keeps its shape at 4096 wide, and the cut file is a usage error
		expect(shrunk.width).toBe(4096);
		expect(Math.abs(shrunk.height - 683)).toBeLessThanOrEqual(1);
		expect(refused.code).toBe("usage");
	}, 60_000);

	it("should keep a reference picture upright, at most 1536 px, and without its EXIF", async () => {
		// GIVEN a 3000×2000 phone photo saved with EXIF orientation 6
		const input = turnedJpeg(jpeg("phone.jpg", "3000x2000"));
		const output = join(dir, "reference.jpg");

		// WHEN it's kept as a character's reference picture
		const tools = await clipTools();
		const size = await Effect.runPromise(tools.photo(input, output, 1536));

		// THEN it's upright at 1024×1536, and the copy carries no EXIF block
		expect(size).toEqual({ width: 1024, height: 1536 });
		expect(readFileSync(output).includes(Buffer.from("Exif\0\0", "binary"))).toBe(false);
	}, 60_000);

	it("should take exactly frame 45 of a working copy", async () => {
		// GIVEN a 3 s 1080×1920 clip at 30 fps whose frames show their own number
		const clip = join(dir, "numbered.mp4");
		ffmpeg([
			...["-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=3"],
			...["-vf", "drawtext=text='%{n}':fontsize=400:fontcolor=white:x=100:y=100"],
			...["-c:v", "libx264", "-pix_fmt", "yuv420p", clip],
		]);
		const reference = join(dir, "reference.png");
		ffmpeg(["-i", clip, "-vf", "select=eq(n\\,45)", "-frames:v", "1", reference]);

		// WHEN frame 45 becomes a slide's picture, as a PNG to compare without loss
		const tools = await clipTools();
		const out = join(dir, "frame-45.png");
		const size = await Effect.runPromise(tools.frame(clip, 45, out));

		// THEN it's the same picture as ffmpeg's own frame 45
		expect(size).toEqual({ width: 1080, height: 1920 });
		expect(readFileSync(out).equals(readFileSync(reference))).toBe(true);
	}, 60_000);
});

// Only macOS has a tool that makes a HEIC, which ffmpeg can't write.
describe.runIf(process.platform === "darwin")("an iPhone photo on real files", () => {
	let dir: string;
	beforeAll(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "shorts-studio-heic-")));
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it("should read all of it, upright, and keep none of its metadata", async () => {
		// GIVEN a 4032×3024 HEIC in many tiles, its left half red, turned a quarter clockwise
		const jpeg = join(dir, "photo.jpg");
		ffmpeg([
			...["-f", "lavfi", "-i", "color=c=blue:s=4032x3024", "-frames:v", "1"],
			...["-vf", "drawbox=w=iw/2:h=ih:c=red:t=fill", "-q:v", "2", jpeg],
		]);
		const bytes = readFileSync(jpeg);
		const exif = Buffer.from(
			"ffe10022457869660000" +
				"4d4d002a00000008" +
				"0001" +
				"011200030000000100060000" +
				"00000000",
			"hex",
		);
		writeFileSync(jpeg, Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]));
		const heic = join(dir, "photo.heic");
		execFileSync("/usr/bin/sips", ["-s", "format", "heic", jpeg, "--out", heic], {
			stdio: "ignore",
		});

		// WHEN it's made a picture
		const output = join(dir, "kept.jpg");
		const tools = await clipTools();
		const size = await Effect.runPromise(tools.photo(heic, output));

		// THEN it's 3024×4032 with what was at the left now on top, and holds no EXIF
		expect(size).toEqual({ width: 3024, height: 4032 });
		const column = execFileSync("ffmpeg", [
			...["-v", "error", "-i", output, "-vf", "scale=1:2:flags=area", "-f", "rawvideo"],
			...["-pix_fmt", "rgb24", "-"],
		]);
		expect(column[0]).toBeGreaterThan(200);
		expect(column[5]).toBeGreaterThan(200);
		expect(readFileSync(output).includes(Buffer.from("Exif\0\0", "binary"))).toBe(false);
	}, 60_000);
});
