/**
 * ffmpeg and ffprobe: reading durations, converting audio and rendering videos. The ffmpeg
 * must be built with libass, or captions can't be burned into drafts.
 */

import { fail } from "@shorts-studio/domain/errors";
import { attempt, failWith } from "@shorts-studio/usecases/attempt";
import { type Check, MediaTools } from "@shorts-studio/usecases/ports";
import { Effect, Layer } from "effect";
import { ProviderEnv } from "./env.ts";
import { RENDERER_VERSION, renderArgs } from "./ffmpeg-render.ts";
import type { ProviderContext } from "./node.ts";
import { firstLine, tryRun } from "./process.ts";

/**
 * Runs ffmpeg or ffprobe to the end, in `cwd` when given. Only a tool that can't start fails
 * here, as `missing-tool`; a tool that ran but refused the job is for the caller to judge.
 */
const runTool = (
	ctx: ProviderContext,
	tool: "ffmpeg" | "ffprobe",
	args: ReadonlyArray<string>,
	cwd?: string,
) =>
	attempt(
		(signal) => ctx.run(tool, args, cwd === undefined ? { signal } : { signal, cwd }),
		failWith("missing-tool", "Check that ffmpeg and ffprobe work: doctor"),
	);

/**
 * Runs ffmpeg, in `cwd` when given (relative paths resolve there). A refusal is `failed`, with
 * the last lines of its stderr, where the reason is.
 */
const runFfmpeg = Effect.fnUntraced(function* (
	ctx: ProviderContext,
	cwd: string | undefined,
	args: ReadonlyArray<string>,
	fix: string,
) {
	const result = yield* runTool(ctx, "ffmpeg", args, cwd);
	if (result.code !== 0) {
		return yield* fail(
			"failed",
			result.stderr.trim().split("\n").slice(-5).join("\n") || `ffmpeg exited with ${result.code}`,
			fix,
		);
	}
});

/** The `max_volume` ffmpeg's volumedetect prints, in dBFS; -inf (pure zeros) as -Infinity. */
export const peakOf = (stderr: string): number | undefined => {
	const match = /max_volume:\s*(-?inf|-?[\d.]+) dB/.exec(stderr);
	if (match?.[1] === undefined) return undefined;
	return match[1].endsWith("inf") ? Number.NEGATIVE_INFINITY : Number.parseFloat(match[1]);
};

const ffmpegCheck = async (ctx: ProviderContext): Promise<Check> => {
	const version = await tryRun(ctx, "ffmpeg", ["-hide_banner", "-version"]);
	if (version === undefined || version.code !== 0) {
		return {
			name: "ffmpeg",
			status: "fail",
			detail: "not found",
			fix: "Enter the Nix shell (nix develop), or install an ffmpeg built with libass.",
		};
	}
	const filters = await tryRun(ctx, "ffmpeg", ["-hide_banner", "-filters"]);
	const hasSubtitles = filters?.stdout.includes(" subtitles ") ?? false;
	return hasSubtitles
		? { name: "ffmpeg", status: "ok", detail: firstLine(version.stdout) }
		: {
				name: "ffmpeg",
				status: "fail",
				detail: `${firstLine(version.stdout)}, without the subtitles filter (no libass)`,
				fix: "Use the Nix shell's ffmpeg-full (nix develop), or an ffmpeg built with --enable-libass.",
			};
};

const ffprobeCheck = async (ctx: ProviderContext): Promise<Check> => {
	const result = await tryRun(ctx, "ffprobe", ["-hide_banner", "-version"]);
	return result?.code === 0
		? { name: "ffprobe", status: "ok", detail: firstLine(result.stdout) }
		: {
				name: "ffprobe",
				status: "fail",
				detail: "not found",
				fix: "It ships with ffmpeg: nix develop.",
			};
};

const mediaTools = (ctx: ProviderContext): MediaTools["Service"] => ({
	provider: "ffmpeg",
	keys: [],
	checks: Effect.promise(() => Promise.all([ffmpegCheck(ctx), ffprobeCheck(ctx)])),
	rendererVersion: RENDERER_VERSION,

	duration: Effect.fn("ffmpeg.duration")(function* (file: string) {
		const result = yield* runTool(ctx, "ffprobe", [
			"-v",
			"error",
			"-show_entries",
			"format=duration",
			"-of",
			"default=nw=1:nk=1",
			file,
		]);
		const seconds = Number.parseFloat(result.stdout.trim());
		if (result.code !== 0 || !Number.isFinite(seconds)) {
			return yield* fail(
				"failed",
				`ffprobe couldn't read ${file}: ${result.stderr.trim() || "no duration"}`,
				"Check that the file is audio or video ffprobe can read.",
			);
		}
		return seconds;
	}),

	audioStreams: Effect.fn("ffmpeg.audioStreams")(function* (file: string) {
		const result = yield* runTool(ctx, "ffprobe", [
			"-v",
			"error",
			"-select_streams",
			"a",
			"-show_entries",
			"stream=index",
			"-of",
			"csv=p=0",
			file,
		]);
		// ffprobe refusing the file means it isn't audio or video, not that ffprobe is missing.
		if (result.code !== 0) return undefined;
		return result.stdout.split("\n").filter((line) => line.trim() !== "").length;
	}),

	peakDb: Effect.fn("ffmpeg.peakDb")(function* (file: string) {
		const result = yield* runTool(ctx, "ffmpeg", [
			"-hide_banner",
			"-nostats",
			"-i",
			file,
			"-vn",
			"-af",
			"volumedetect",
			"-f",
			"null",
			"-",
		]);
		const peak = peakOf(result.stderr);
		if (result.code !== 0 || peak === undefined) {
			return yield* fail(
				"failed",
				`ffmpeg couldn't measure the level of ${file}: ${result.stderr.trim().split("\n").slice(-3).join(" ") || `exit ${result.code}`}`,
				"Check that the file is audio ffmpeg can read.",
			);
		}
		return peak;
	}),

	extractAudio: (input, output) =>
		runFfmpeg(
			ctx,
			undefined,
			[
				"-hide_banner",
				"-loglevel",
				"error",
				"-y",
				"-i",
				input,
				"-vn",
				"-c:a",
				"aac",
				"-b:a",
				"192k",
				output,
			],
			"Check that the file is audio or video ffmpeg can read.",
		),

	renderVideo: (job) =>
		runFfmpeg(
			ctx,
			job.cwd,
			renderArgs(job.beats, job.audio, job.captions, job.output),
			"Check ffmpeg with doctor (it needs libass), then run it again.",
		),

	copyAudio: (cwd, input, output) =>
		runFfmpeg(
			ctx,
			cwd,
			["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-c", "copy", output],
			"Check ffmpeg with doctor, then run it again.",
		),
});

export const ffmpegLayer = Layer.effect(MediaTools, ProviderEnv.useSync(mediaTools));
