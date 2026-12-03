import { ClipTools } from "@shorts-studio/usecases/ports";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
	CLIP_CONVERT_VERSION,
	convertArgs,
	type FfprobeOutput,
	ffmpegClipLayer,
	type ProbedClip,
	pictureFilters,
	probedClip,
} from "./ffmpeg-clip.ts";
import { providerContext, providerOf } from "./test/context.ts";

type Probe = typeof FfprobeOutput.Type;
type Stream = Probe["streams"][number];

/** A video stream; a field given as undefined is left out, as ffprobe leaves out what it lacks. */
const video = (fields: { [K in keyof Stream]?: Stream[K] | undefined } = {}): Stream =>
	Object.fromEntries(
		Object.entries({
			index: 0,
			codec_type: "video",
			width: 1080,
			height: 1920,
			duration: "4.000000",
			...fields,
		}).filter(([, value]) => value !== undefined),
	) as Stream;

const audio = (index: number): Stream => ({ index, codec_type: "audio" });

const probe = (streams: ReadonlyArray<Stream>, format: Probe["format"] = {}): Probe => ({
	streams,
	format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "4.200000", ...format },
});

const dolbyVision = (
	profile: number,
	compatibility: number,
): NonNullable<Stream["side_data_list"]> => [
	{
		side_data_type: "DOVI configuration record",
		dv_profile: profile,
		dv_bl_signal_compatibility_id: compatibility,
	},
];

describe("probedClip", () => {
	it("should read a portrait phone clip with sound", () => {
		// GIVEN a portrait video and an audio stream
		// WHEN the probe is read
		const clip = probedClip(probe([video(), audio(1)]));

		// THEN it's that size, as long as its video, with sound, SDR
		expect(clip).toMatchObject({
			width: 1080,
			height: 1920,
			durationSec: 4,
			hasSound: true,
			colours: { kind: "sdr" },
			videoStream: 0,
			audioStream: 1,
		});
	});

	it("should take a quarter-turned clip as it's shown", () => {
		// GIVEN a phone clip stored landscape with a 90° display rotation
		const turned = video({
			width: 1920,
			height: 1080,
			side_data_list: [{ side_data_type: "Display Matrix", rotation: -90 }],
		});

		// WHEN the probe is read
		// THEN it's portrait
		expect(probedClip(probe([turned]))).toMatchObject({ width: 1080, height: 1920 });
	});

	it("should find no video in audio with cover art, or in a still image", () => {
		// GIVEN an audio file whose only video stream is its cover, and a PNG
		const coverArt = probe([audio(0), video({ index: 1, disposition: { attached_pic: 1 } })]);
		const still = probe([video({ duration: undefined })], { format_name: "png_pipe" });

		// WHEN they're read
		// THEN neither is a clip
		expect(probedClip(coverArt)).toBeUndefined();
		expect(probedClip(still)).toBeUndefined();
		expect(probedClip(probe([audio(0)]))).toBeUndefined();
	});

	it("should map the first real video and the first sound, wherever they are", () => {
		// GIVEN cover art first, then video, then two audio tracks
		const streams = [
			video({ index: 0, disposition: { attached_pic: 1 } }),
			audio(1),
			video({ index: 2 }),
			audio(3),
		];

		// WHEN the probe is read
		// THEN the working copy takes video 2 and audio 1
		expect(probedClip(probe(streams))).toMatchObject({ videoStream: 2, audioStream: 1 });
	});

	it("should use the video's own length, not the file's", () => {
		// GIVEN a file 4.2 s long whose video lasts 4 s
		// WHEN the probe is read
		// THEN the clip lasts 4 s; with no stream length, the file's stands in
		expect(probedClip(probe([video()]))?.durationSec).toBe(4);
		expect(probedClip(probe([video({ duration: undefined })]))?.durationSec).toBe(4.2);
	});

	it("should tell HLG, PQ and SDR apart", () => {
		// GIVEN streams tagged HLG, PQ and BT.709
		// WHEN they're read
		// THEN their colours say so
		const coloursOf = (fields: Partial<Stream>) => probedClip(probe([video(fields)]))?.colours;
		expect(coloursOf({ color_transfer: "arib-std-b67" })).toEqual({ kind: "hdr", transfer: "hlg" });
		expect(coloursOf({ color_transfer: "smpte2084" })).toEqual({ kind: "hdr", transfer: "pq" });
		expect(coloursOf({ color_transfer: "bt709", color_primaries: "bt709" })).toEqual({
			kind: "sdr",
		});
	});

	it("should convert Dolby Vision through its base layer, and refuse profile 5", () => {
		// GIVEN Dolby Vision 8.4 (HLG base), 8.1 (HDR10 base) and 5 (no compatible base)
		const coloursOf = (profile: number, compatibility: number) =>
			probedClip(probe([video({ side_data_list: dolbyVision(profile, compatibility) })]))?.colours;

		// WHEN they're read
		// THEN 8.4 is HLG, 8.1 is PQ, and 5 can't be converted
		expect(coloursOf(8, 4)).toEqual({ kind: "hdr", transfer: "hlg" });
		expect(coloursOf(8, 1)).toEqual({ kind: "hdr", transfer: "pq" });
		expect(coloursOf(5, 0)).toMatchObject({
			kind: "unknown",
			why: expect.stringContaining("profile 5"),
		});
	});

	it("should refuse wide-gamut colours with no transfer tag rather than guess", () => {
		// GIVEN BT.2020 primaries and no transfer
		// WHEN read
		// THEN it can't tell how to convert them
		expect(probedClip(probe([video({ color_primaries: "bt2020" })]))?.colours.kind).toBe("unknown");
	});
});

const clip = (fields: Partial<ProbedClip> = {}): ProbedClip => ({
	width: 1920,
	height: 1080,
	durationSec: 10,
	hasSound: true,
	colours: { kind: "sdr" },
	videoStream: 0,
	audioStream: 1,
	primaries: "bt709",
	matrix: "bt709",
	...fields,
});

describe("convertArgs", () => {
	const job = { input: "/in/walk.mov", from: 2.5, output: "/post/clips/x.mp4" };

	it("should seek to the start and keep at most 60 s of the probe's own streams", () => {
		// GIVEN a landscape clip with sound
		// WHEN its working copy's arguments are built
		const args = convertArgs(clip(), job).join(" ");

		// THEN it seeks before reading, keeps 60 s, and maps exactly the probed streams
		expect(args).toContain("-ss 2.500000 -i /in/walk.mov -t 60 -map 0:0 -map 0:1");
		// AND makes 30 fps at a steady rate, without the original's metadata
		expect(args).toContain("-fps_mode cfr -r 30");
		expect(args).toContain("-map_metadata -1");
	});

	it("should leave sound out of a clip without any", () => {
		// GIVEN a clip with no audio
		// WHEN its arguments are built
		const args = convertArgs(clip({ audioStream: undefined, hasSound: false }), job);

		// THEN no audio is mapped or encoded
		expect(args).toContain("-an");
		expect(args).not.toContain("aac");
	});

	it("should scale SDR so the crop fits, converting its colours to BT.709", () => {
		// GIVEN a landscape SDR clip
		// WHEN its picture filters are built
		// THEN the frame rate comes first, then the size the crop needs
		expect(pictureFilters(clip())).toBe(
			"fps=30,scale=3414:1920:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,setsar=1",
		);
	});

	it("should convert wide-gamut SDR's primaries, not only its matrix", () => {
		// GIVEN a portrait SDR clip tagged BT.2020
		const wide = clip({ width: 1080, height: 1920, primaries: "bt2020", matrix: "bt2020nc" });

		// WHEN its picture filters are built
		// THEN its colours are converted to BT.709 before it's scaled
		expect(pictureFilters(wide)).toMatch(
			/^fps=30,colorspace=all=bt709:iall=bt2020:itrc=bt709:format=yuv420p,scale=1080:1920:/,
		);
	});

	it("should tone-map HDR to SDR after scaling, from the probe's own tags", () => {
		// GIVEN an HLG clip tagged BT.2020
		const hlg = clip({
			width: 1080,
			height: 1920,
			colours: { kind: "hdr", transfer: "hlg" },
			primaries: "bt2020",
			matrix: "bt2020nc",
		});

		// WHEN its picture filters are built
		const filters = pictureFilters(hlg);

		// THEN it's scaled and linearised in one step, then tone-mapped to BT.709
		expect(filters).toMatch(
			/^fps=30,zscale=w=1080:h=1920:f=lanczos:tin=arib-std-b67:pin=bt2020:min=bt2020nc:t=linear:npl=100,/,
		);
		expect(filters).toContain("tonemap=tonemap=mobius");
		expect(filters).toContain("zscale=t=bt709:m=bt709:r=tv,format=yuv420p");
	});

	it("should have a version to put in the working copies' names", () => {
		// GIVEN the convert recipe
		// WHEN its version is read
		// THEN it's a whole number
		expect(Number.isInteger(CLIP_CONVERT_VERSION)).toBe(true);
	});
});

describe("ClipTools on a machine without ffmpeg's zscale", () => {
	it("should warn in doctor and refuse HDR with missing-tool", async () => {
		// GIVEN an ffmpeg whose filter list has no zscale, and an HLG clip by ffprobe's account
		const hlgProbe = JSON.stringify(
			probe([video({ color_transfer: "arib-std-b67", color_primaries: "bt2020" })]),
		);
		const tools = await providerOf(
			ClipTools,
			ffmpegClipLayer,
			providerContext({
				run: async (file, args) =>
					file === "ffprobe"
						? { code: 0, stdout: hlgProbe, stderr: "" }
						: args.includes("-filters")
							? { code: 0, stdout: " ... scale   V->V   Scale the input video size.\n", stderr: "" }
							: { code: 1, stdout: "", stderr: "should not run" },
			}),
		);

		// WHEN doctor checks it, and the clip is converted
		const checks = await Effect.runPromise(tools.checks);
		const error = await Effect.runPromise(
			Effect.flip(tools.convert({ input: "/in/hlg.mov", from: 0, output: "/out/x.mp4" })),
		);

		// THEN doctor warns without failing, and the import fails with the way to get zscale
		expect(checks).toEqual([
			expect.objectContaining({ name: "zscale", status: "warn", code: "missing-tool" }),
		]);
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain("ffmpeg-full");
	});
});
