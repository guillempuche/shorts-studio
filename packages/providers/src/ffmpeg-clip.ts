// ffprobe and ffmpeg for clips: what a video is, and its working copy. Phone video comes in many
// forms (rotated, variable frame rate, HDR), so each clip is converted once into one form the
// draft can cut frame for frame: upright, 30 fps steady, SDR, big enough for a 1080×1920 crop.
//
// HDR needs ffmpeg's `zscale` (libzimg), which Nix's ffmpeg-full has and many builds don't.

import { closeSync, fstatSync, openSync, readSync, rmSync } from "node:fs";
import { extname } from "node:path";
import { workingSize } from "@shorts-studio/domain/clip";
import { type ByteSource, heicSizeOf, isHeic } from "@shorts-studio/domain/images/image-bytes";
import { CLIP } from "@shorts-studio/domain/render/numbers";
import type { Check, PictureSize } from "@shorts-studio/kernel";
import {
	type ClipConversion,
	type ClipProbe,
	ClipTools,
	fail,
	noZscaleFix,
	type ShortsError,
	tryRun,
	userStep,
} from "@shorts-studio/kernel";
import type { ProviderContext } from "@shorts-studio/manifest";
import { type Focus, FRAME, ProviderEnv } from "@shorts-studio/manifest";
import { SLIDE_PHOTO_MAX } from "@shorts-studio/usecases/render/ports";
import { Effect, Layer, Result, Schema } from "effect";
import { runFfmpeg, runTool } from "./ffmpeg.ts";
import { cropToFrame } from "./ffmpeg-stills.ts";

/** Bump when working copies come out differently: it's in their names, so old ones aren't reused. */
export const CLIP_CONVERT_VERSION = 1;

const SideData = Schema.Struct({
	side_data_type: Schema.String,
	rotation: Schema.optionalKey(Schema.Finite),
	dv_profile: Schema.optionalKey(Schema.Int),
	dv_bl_signal_compatibility_id: Schema.optionalKey(Schema.Int),
});

const Stream = Schema.Struct({
	index: Schema.Int,
	codec_type: Schema.optionalKey(Schema.String),
	width: Schema.optionalKey(Schema.Int),
	height: Schema.optionalKey(Schema.Int),
	duration: Schema.optionalKey(Schema.String),
	color_transfer: Schema.optionalKey(Schema.String),
	color_primaries: Schema.optionalKey(Schema.String),
	color_space: Schema.optionalKey(Schema.String),
	disposition: Schema.optionalKey(Schema.Struct({ attached_pic: Schema.optionalKey(Schema.Int) })),
	side_data_list: Schema.optionalKey(Schema.Array(SideData)),
});
type Stream = typeof Stream.Type;

/** The parts of `ffprobe -show_streams -show_format -of json` a clip needs. */
export const FfprobeOutput = Schema.Struct({
	streams: Schema.Array(Stream),
	format: Schema.Struct({
		format_name: Schema.optionalKey(Schema.String),
		duration: Schema.optionalKey(Schema.String),
	}),
});
type FfprobeOutput = typeof FfprobeOutput.Type;

/** A probe with what converting it needs: which streams, and how its HDR colours are tagged. */
export interface ProbedClip extends ClipProbe {
	readonly videoStream: number;
	readonly audioStream: number | undefined;
	/** Its colour tags, when it has them. */
	readonly primaries: string | undefined;
	readonly matrix: string | undefined;
}

/** ffprobe's names for formats that hold one still picture, which a clip can't be. */
const STILL_FORMATS = /^(image2|\w+_pipe)$/u;

/** The first stream that's really video: not cover art in an audio file. */
const videoOf = (probe: FfprobeOutput): Stream | undefined =>
	STILL_FORMATS.test(probe.format.format_name ?? "")
		? undefined
		: probe.streams.find(
				(stream) =>
					stream.codec_type === "video" &&
					stream.disposition?.attached_pic !== 1 &&
					stream.width !== undefined &&
					stream.height !== undefined,
			);

/** A side data record of `stream`, by its type. */
const sideData = (stream: Stream, type: string) =>
	stream.side_data_list?.find((data) => data.side_data_type === type);

/** Turned a quarter, a phone's portrait clip is stored landscape: shown, it's the other way. */
const turnedQuarter = (stream: Stream): boolean =>
	Math.abs(sideData(stream, "Display Matrix")?.rotation ?? 0) % 180 === 90;

/** Dolby Vision's base layer, by its compatibility id: what ffmpeg can convert without the RPU. */
const DOLBY_VISION_BASE: Readonly<Record<number, ClipProbe["colours"]>> = {
	1: { kind: "hdr", transfer: "pq" },
	2: { kind: "sdr" },
	4: { kind: "hdr", transfer: "hlg" },
};

/**
 * How `stream` stores its colours. Dolby Vision converts through its base layer; profile 5 has
 * none ffmpeg can read. Wide-gamut primaries with no transfer tag could be HDR or not, so they're
 * refused rather than guessed.
 */
export const coloursOf = (stream: Stream): ClipProbe["colours"] => {
	const transfer = stream.color_transfer;
	if (transfer === "arib-std-b67") return { kind: "hdr", transfer: "hlg" };
	if (transfer === "smpte2084") return { kind: "hdr", transfer: "pq" };
	const dolbyVision =
		sideData(stream, "DOVI configuration record") ?? sideData(stream, "Dolby Vision RPU Data");
	if (dolbyVision !== undefined) {
		const base = DOLBY_VISION_BASE[dolbyVision.dv_bl_signal_compatibility_id ?? 0];
		return (
			base ?? {
				kind: "unknown",
				why: `it's Dolby Vision${dolbyVision.dv_profile === undefined ? "" : ` profile ${dolbyVision.dv_profile}`} with no base layer ffmpeg can convert`,
			}
		);
	}
	const tagged = transfer !== undefined && transfer !== "unknown";
	if (!tagged && stream.color_primaries === "bt2020") {
		return {
			kind: "unknown",
			why: "its colours are wide-gamut with no transfer tag, so it can't tell whether they're HDR",
		};
	}
	return { kind: "sdr" };
};

const parseSeconds = (text: string | undefined): number | undefined => {
	const seconds = text === undefined ? Number.NaN : Number.parseFloat(text);
	return Number.isFinite(seconds) ? seconds : undefined;
};

/** What ffprobe's output says about a clip, or undefined when it has no video. */
export const probedClip = (probe: FfprobeOutput): ProbedClip | undefined => {
	const video = videoOf(probe);
	if (video?.width === undefined || video.height === undefined) return undefined;
	const audio = probe.streams.find((s) => s.codec_type === "audio");
	const turned = turnedQuarter(video);
	return {
		width: turned ? video.height : video.width,
		height: turned ? video.width : video.height,
		durationSec: parseSeconds(video.duration) ?? parseSeconds(probe.format.duration) ?? 0,
		hasSound: audio !== undefined,
		colours: coloursOf(video),
		videoStream: video.index,
		audioStream: audio?.index,
		primaries: video.color_primaries,
		matrix: video.color_space,
	};
};

/** Seconds as ffmpeg's time argument, to the microsecond: no exponent, no float noise. */
const secondsArg = (seconds: number): string => seconds.toFixed(6);

/**
 * Every working copy says it's SDR BT.709 in limited range, on each frame: encoder options alone
 * lose to the frames' own (often unknown) tags.
 */
const SDR_TAGS =
	"setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,setsar=1";

/**
 * The filters that make the working copy's pictures. The frame rate comes first, then the size,
 * so the costly HDR work runs on as few and as small frames as it can. HDR is tone-mapped in
 * linear light at 100 nits (`mobius` keeps SDR-range colours as they were).
 */
export const pictureFilters = (clip: ProbedClip): string => {
	const { width, height } = workingSize(clip);
	if (clip.colours.kind !== "hdr") {
		// Wide-gamut SDR keeps its look only with its primaries converted too, not just its matrix.
		const wide =
			clip.primaries === "bt2020"
				? "colorspace=all=bt709:iall=bt2020:itrc=bt709:format=yuv420p,"
				: "";
		return `fps=${FRAME.fps},${wide}scale=${width}:${height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p,${SDR_TAGS}`;
	}
	const transfer = clip.colours.transfer === "hlg" ? "arib-std-b67" : "smpte2084";
	return [
		`fps=${FRAME.fps}`,
		`zscale=w=${width}:h=${height}:f=lanczos:tin=${transfer}:pin=${clip.primaries ?? "bt2020"}:min=${clip.matrix ?? "bt2020nc"}:t=linear:npl=100`,
		// Float RGB, so linear-light values above SDR white survive until `tonemap` compresses them.
		"format=gbrpf32le",
		"zscale=p=bt709",
		"tonemap=tonemap=mobius:desat=0",
		"zscale=t=bt709:m=bt709:r=tv",
		"format=yuv420p",
		SDR_TAGS,
	].join(",");
};

/**
 * The ffmpeg arguments for a working copy: from `from`, at most `CLIP.maxSec`, the probe's video
 * and first sound, tagged SDR BT.709 with nothing of the original's metadata left.
 */
export const convertArgs = (clip: ProbedClip, job: ClipConversion): ReadonlyArray<string> => [
	"-hide_banner",
	"-loglevel",
	"error",
	"-y",
	"-ss",
	secondsArg(job.from),
	"-i",
	job.input,
	"-t",
	String(CLIP.maxSec),
	"-map",
	`0:${clip.videoStream}`,
	...(clip.audioStream === undefined ? ["-an"] : ["-map", `0:${clip.audioStream}`]),
	"-vf",
	pictureFilters(clip),
	"-fps_mode",
	"cfr",
	"-r",
	String(FRAME.fps),
	"-c:v",
	"libx264",
	"-preset",
	"fast",
	"-crf",
	"18",
	...(clip.audioStream === undefined
		? []
		: ["-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"]),
	"-map_metadata",
	"-1",
	"-movflags",
	"+faststart",
	job.output,
];

const decodeProbe = Schema.decodeUnknownResult(Schema.fromJsonString(FfprobeOutput));

/** Whether this ffmpeg has `zscale`, which HDR clips need. */
const hasZscale = (ctx: ProviderContext) =>
	runTool(ctx, "ffmpeg", ["-hide_banner", "-filters"]).pipe(
		Effect.map((result) => result.stdout.includes(" zscale ")),
	);

const zscaleCheck = async (ctx: ProviderContext): Promise<ReadonlyArray<Check>> => {
	const filters = await tryRun(ctx, "ffmpeg", ["-hide_banner", "-filters"]);
	// No ffmpeg at all is the ffmpeg row's to report.
	if (filters === undefined || filters.code !== 0) return [];
	return filters.stdout.includes(" zscale ")
		? [{ name: "zscale", status: "ok", detail: "HDR clips can be imported" }]
		: [
				{
					name: "zscale",
					status: "warn",
					detail:
						"this ffmpeg has no zscale filter, so HDR clips (most iPhone video) can't be imported",
					fix: noZscaleFix(ctx.host),
					code: "missing-tool",
				},
			];
};

/** At most `longSide` on the long side, never enlarged. */
const scaleWithin = (longSide: number): string =>
	`scale='min(${longSide},iw)':'min(${longSide},ih)':force_original_aspect_ratio=decrease`;

const SLIDE_PHOTO_SCALE = scaleWithin(SLIDE_PHOTO_MAX);

/** JPEG at a quality a slide can't tell apart; a PNG output keeps its transparency. */
const pictureQuality = (output: string): ReadonlyArray<string> =>
	extname(output).toLowerCase() === ".png" ? [] : ["-q:v", "2"];

/**
 * ffmpeg's arguments for a picture: a slide's, or a character's reference. ffmpeg turns an image
 * by its EXIF orientation on its own, and the copy keeps no orientation, so Takumi, which ignores
 * it, draws it upright too. No metadata is copied, so a phone's GPS position never leaves with a
 * reference picture. A damaged file fails (`explode`) instead of becoming a blank picture.
 */
export const photoArgs = (
	input: string,
	output: string,
	longSide: number = SLIDE_PHOTO_MAX,
): ReadonlyArray<string> => [
	...["-hide_banner", "-loglevel", "error", "-err_detect", "explode", "-xerror", "-y"],
	...["-i", input, "-vf", scaleWithin(longSide), "-frames:v", "1", "-map_metadata", "-1"],
	...pictureQuality(output),
	output,
];

/**
 * ffmpeg's arguments for frame `frame` of a working copy, counted from 0, as a slide's picture.
 * No `explode`: the working copy is one shorts-studio wrote and checked when the clip came in.
 */
export const frameArgs = (input: string, frame: number, output: string): ReadonlyArray<string> => [
	...["-hide_banner", "-loglevel", "error", "-y", "-i", input],
	// The comma inside `eq` is escaped, or the filter graph would read it as the next filter.
	...["-vf", `select=eq(n\\,${frame}),${SLIDE_PHOTO_SCALE}`, "-frames:v", "1"],
	...pictureQuality(output),
	output,
];

const damagedPhoto = (file: string) =>
	fail(
		"usage",
		`${file} isn't a whole photo: it's cut off or damaged`,
		"Send the photo again, or pick another.",
	);

/** macOS's own picture converter, which reads any photo an iPhone takes. */
const SIPS = "/usr/bin/sips";

/** sips's arguments for a JPEG of `input`, nearly lossless since ffmpeg encodes it once more. */
export const sipsArgs = (input: string, output: string): ReadonlyArray<string> => [
	...["-s", "format", "jpeg", "-s", "formatOptions", "95"],
	...[input, "--out", output],
];

/** `size` with its long side at most `longSide`, as `scaleWithin` makes it. */
const sizeWithin = ({ width, height }: PictureSize, longSide: number): PictureSize => {
	const scale = Math.min(1, longSide / Math.max(width, height));
	return { width: width * scale, height: height * scale };
};

/** Whether two sizes are one, give or take the pixel a scale rounds. */
const sameSize = (a: PictureSize, b: PictureSize): boolean =>
	Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;

/**
 * What `file` is when it's an iPhone photo: the size its header gives, undefined when that's cut
 * off. A file that can't be opened isn't one: ffmpeg then says what's wrong with it.
 */
const heicOf = (file: string): { readonly size: PictureSize | undefined } | undefined => {
	let fd: number;
	try {
		fd = openSync(file, "r");
	} catch {
		return undefined;
	}
	try {
		const { size } = fstatSync(fd);
		const source: ByteSource = {
			read: (offset, length) => {
				const bytes = new Uint8Array(Math.max(0, Math.min(length, size - offset)));
				return bytes.subarray(0, readSync(fd, bytes, 0, bytes.length, offset));
			},
		};
		return isHeic(source.read(0, 12)) ? { size: heicSizeOf(source) } : undefined;
	} finally {
		closeSync(fd);
	}
};

const clipTools = (ctx: ProviderContext): ClipTools["Service"] => {
	const probe = Effect.fn("ffmpeg.probeClip")(function* (file: string) {
		const result = yield* runTool(ctx, "ffprobe", [
			"-v",
			"error",
			"-show_streams",
			"-show_format",
			"-of",
			"json",
			file,
		]);
		// ffprobe refusing the file means it isn't video, not that ffprobe is missing.
		if (result.code !== 0) return undefined;
		const decoded = decodeProbe(result.stdout);
		if (Result.isFailure(decoded)) {
			return yield* fail(
				"failed",
				`ffprobe's description of ${file} wasn't what shorts-studio expects: ${decoded.failure.message}`,
				"Check ffmpeg with doctor; if it's fine, report this with the file's ffprobe output.",
			);
		}
		return probedClip(decoded.success);
	});

	/** How many frames a working copy has, counted from its packets. */
	const frames = Effect.fn("ffmpeg.countFrames")(function* (file: string) {
		const result = yield* runTool(ctx, "ffprobe", [
			"-v",
			"error",
			"-count_packets",
			"-select_streams",
			"v:0",
			"-show_entries",
			"stream=nb_read_packets",
			"-of",
			"csv=p=0",
			file,
		]);
		const count = Number.parseInt(result.stdout.trim(), 10);
		if (result.code !== 0 || !Number.isInteger(count)) {
			return yield* fail(
				"failed",
				`ffprobe couldn't count the frames of ${file}: ${result.stderr.trim() || "no count"}`,
				"Import the clip again.",
			);
		}
		return count;
	});

	const convert = Effect.fn("ffmpeg.convertClip")(function* (job: ClipConversion) {
		const clip = yield* probe(job.input);
		if (clip === undefined) {
			return yield* fail("usage", `${job.input} has no video.`, "Choose a video file.");
		}
		const { colours } = clip;
		if (colours.kind === "unknown") {
			return yield* fail(
				"missing-tool",
				`${job.input} can't be converted: ${colours.why}.`,
				"Export it as SDR first (on an iPhone: share it with Most Compatible, or turn off HDR Video).",
			);
		}
		const hdr = colours.kind === "hdr";
		if (hdr && !(yield* hasZscale(ctx))) {
			return yield* fail(
				"missing-tool",
				`${job.input} is HDR video, and this ffmpeg has no zscale filter to convert it to SDR.`,
				`${noZscaleFix(ctx.host)} Or export it as SDR first (on an iPhone: share it with Most Compatible).`,
			);
		}
		yield* runFfmpeg(
			ctx,
			undefined,
			convertArgs(clip, job),
			"Check that the file is video ffmpeg can read, and ffmpeg with doctor.",
		).pipe(
			// zscale refusing the colours is a tool that can't do this file, not a bad file.
			Effect.mapError((error) =>
				hdr
					? fail(
							"missing-tool",
							`ffmpeg couldn't convert ${job.input}'s HDR colours to SDR: ${error.message}`,
							"Export it as SDR first (on an iPhone: share it with Most Compatible), then import that.",
						)
					: error,
			),
		);
		return { frames: yield* frames(job.output) };
	});

	/**
	 * A 1080×1920 JPEG of an image, cropped at its focus as the draft crops it: a smaller file goes
	 * inline to a clip model.
	 */
	const still = (input: string, output: string, focus?: Focus) =>
		runFfmpeg(
			ctx,
			undefined,
			[
				...["-hide_banner", "-loglevel", "error", "-y", "-i", input],
				...[
					"-vf",
					focus === undefined
						? `scale=${FRAME.width}:${FRAME.height}:force_original_aspect_ratio=increase,crop=${FRAME.width}:${FRAME.height}`
						: `${cropToFrame(focus)},scale=${FRAME.width}:${FRAME.height},setsar=1`,
				],
				...["-frames:v", "1", "-q:v", "3", output],
			],
			"Check that the beat's image is a JPEG, PNG or WebP ffmpeg can read, and ffmpeg with doctor.",
		);

	/** A picture's size as ffprobe reads it from the file just written. */
	const pictureSize = Effect.fn("ffmpeg.pictureSize")(function* (file: string) {
		const result = yield* runTool(ctx, "ffprobe", [
			...["-v", "error", "-select_streams", "v:0"],
			...["-show_entries", "stream=width,height", "-of", "csv=p=0", file],
		]);
		const [width, height] = result.stdout.trim().split(",").map(Number);
		if (result.code !== 0 || !Number.isInteger(width) || !Number.isInteger(height)) {
			return yield* fail(
				"failed",
				`ffprobe couldn't read the size of ${file}: ${result.stderr.trim() || "no size"}`,
				"Check ffmpeg with doctor, then run it again.",
			);
		}
		const size: PictureSize = { width: width as number, height: height as number };
		return size;
	});

	const plainPhoto = (input: string, output: string, longSide?: number) =>
		runFfmpeg(ctx, undefined, photoArgs(input, output, longSide), "").pipe(
			// ffmpeg refusing the file means it isn't a whole picture: the agent picks another. A
			// missing ffmpeg stays `missing-tool`, so doctor's fix is the one given.
			Effect.mapError((error) =>
				error.code === "failed"
					? fail(
							"usage",
							// ffmpeg's own log is several lines of decoder detail; the slide list wants one.
							`${input} isn't a whole JPEG, PNG or WebP picture: ffmpeg couldn't read all of it`,
							"Export the picture again, or pick another.",
						)
					: error,
			),
			Effect.andThen(pictureSize(output)),
		);

	/** `plainPhoto` of a JPEG that macOS makes of `input`, which is removed again. */
	const photoBySips = (input: string, output: string, longSide?: number) => {
		const jpeg = `${output}.sips.jpg`;
		return Effect.tryPromise({
			try: (signal) => ctx.run(SIPS, sipsArgs(input, jpeg), { signal }),
			catch: () =>
				fail(
					"failed",
					`${SIPS}, which reads iPhone photos, didn't run.`,
					"Run it again, or ask the user for the photo as a JPEG.",
				),
		}).pipe(
			Effect.andThen(Effect.suspend(() => plainPhoto(jpeg, output, longSide))),
			Effect.ensuring(Effect.sync(() => rmSync(jpeg, { force: true }))),
		);
	};

	/**
	 * An iPhone photo. Its tiles are joined only by a recent ffmpeg, and an older one may give a
	 * single tile and call it done, so a result counts only at the size the photo's header gives.
	 */
	const heicPhoto = Effect.fn("ffmpeg.heicPhoto")(function* (
		input: string,
		output: string,
		size: PictureSize | undefined,
		longSide: number = SLIDE_PHOTO_MAX,
	) {
		if (size === undefined) {
			return yield* damagedPhoto(input);
		}
		const expected = sizeWithin(size, longSide);
		const onlyWhole = (made: Effect.Effect<PictureSize, ShortsError>) =>
			Effect.filterOrFail(
				made,
				(picture) => sameSize(picture, expected),
				// Nobody reads these words: `mapError` below replaces every `usage` error.
				() => fail("usage", "Only a part of the photo was read.", ""),
			);
		const onMac = ctx.host.platform === "darwin";
		const byFfmpeg = onlyWhole(plainPhoto(input, output, longSide));
		return yield* byFfmpeg.pipe(
			Effect.catch((error) =>
				// Without ffmpeg nothing else here can work, so its own error, and fix, is the one given.
				onMac && error.code !== "missing-tool"
					? onlyWhole(photoBySips(input, output, longSide))
					: Effect.fail(error),
			),
			Effect.mapError((error) => {
				// Only `usage` is about the photo: a tool that is missing or didn't start says so itself.
				if (error.code !== "usage") return error;
				// macOS reads every photo an iPhone takes, so one it can't read is the photo's fault.
				return onMac
					? damagedPhoto(input)
					: fail(
							"missing-tool",
							`${input} is a HEIC or AVIF photo, and the ffmpeg on this computer can't read all of it`,
							"Ask the user for it as a JPEG. From an iPhone: in Photos, Share, then Options, then Most Compatible, and send it again. Or a newer ffmpeg may read it (doctor names the one in use).",
							[
								userStep(
									undefined,
									"the user saves the photo as a JPEG (from an iPhone: Share, Options, Most Compatible) and sends it again",
								),
							],
						);
			}),
		);
	});

	const photo = (input: string, output: string, longSide?: number) =>
		Effect.suspend(() => {
			const heic = heicOf(input);
			return heic === undefined
				? plainPhoto(input, output, longSide)
				: heicPhoto(input, output, heic.size, longSide);
		});

	const frame = (input: string, index: number, output: string) =>
		runFfmpeg(
			ctx,
			undefined,
			frameArgs(input, index, output),
			"Import the clip again: its working copy can't be read.",
		).pipe(Effect.andThen(pictureSize(output)));

	return {
		provider: "ffmpeg",
		keys: [],
		checks: Effect.promise(() => zscaleCheck(ctx)),
		convertVersion: CLIP_CONVERT_VERSION,
		probe,
		convert,
		frames,
		still,
		photo,
		frame,
	};
};

export const ffmpegClipLayer = Layer.effect(ClipTools, ProviderEnv.useSync(clipTools));
