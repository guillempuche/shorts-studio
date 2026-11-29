/**
 * ffmpeg and ffprobe: reading durations, converting audio and rendering videos. The ffmpeg
 * must be built with libass, or captions can't be burned into drafts.
 */

import { join } from "node:path";
import { toAss } from "@shorts-studio/domain/captions";
import { fail } from "@shorts-studio/domain/errors";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import { attempt, failWith } from "@shorts-studio/usecases/attempt";
import { writeFileAtomic } from "@shorts-studio/usecases/files";
import {
	type Check,
	type DraftJob,
	type DraftText,
	MediaTools,
	Renderer,
	type TextRenderer,
} from "@shorts-studio/usecases/ports";
import { Effect, Layer } from "effect";
import { ProviderEnv } from "./env.ts";
import { ASS_VERSION, RENDERER_VERSION, renderArgs } from "./ffmpeg-render.ts";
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

	copyAudio: (cwd, input, output) =>
		runFfmpeg(
			ctx,
			cwd,
			["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-c", "copy", output],
			"Check ffmpeg with doctor, then run it again.",
		),
});

export const ffmpegLayer = Layer.effect(MediaTools, ProviderEnv.useSync(mediaTools));

/** The ASS file the captions are burned in from, written into the post folder. */
const CAPTIONS_ASS = "captions.ass";

/** Takumi comes in a later version; until then `render.text: "takumi"` can't draw text. */
const takumiMissing = fail(
	"missing-tool",
	"This build of shorts-studio has no Takumi, so render.text \"takumi\" can't draw a draft's captions.",
	'Set render.text to "ass" in config.json, or unset SHORTS_RENDER_TEXT.',
);

/** Whether a job draws anything over the beats. */
const hasText = (text: DraftText | undefined): text is DraftText =>
	text !== undefined && (text.groups.length > 0 || shownHook(text.hook) !== undefined);

/**
 * ffmpeg renders every draft and clip: the beats, their motion and the audio. With `ass`, libass
 * burns in the captions in the same run, from a `captions.ass` written beside the post. A job
 * with no text needs no text renderer, so CapCut clips render whatever `render.text` says.
 */
const renderer = (ctx: ProviderContext, text: TextRenderer): Renderer["Service"] => {
	const run = (job: DraftJob, captionsAss: string | undefined) =>
		runFfmpeg(
			ctx,
			job.cwd,
			renderArgs(job.beats, job.audio, captionsAss, job.output),
			"Check ffmpeg with doctor (it needs libass), then run it again.",
		);
	return {
		provider: "ffmpeg",
		keys: [],
		checks: Effect.succeed(
			text === "takumi"
				? [
						{
							name: "takumi",
							status: "fail",
							detail: takumiMissing.message,
							fix: takumiMissing.fix,
							code: "missing-tool",
						},
					]
				: [],
		),
		videoVersion: RENDERER_VERSION,
		text,
		textVersion: text === "ass" ? Effect.succeed(ASS_VERSION) : Effect.fail(takumiMissing),
		render: (job) => {
			if (!hasText(job.text)) return run(job, undefined);
			if (text === "takumi") return Effect.fail(takumiMissing);
			const { groups, style, hook } = job.text;
			return writeFileAtomic(join(job.cwd, CAPTIONS_ASS), toAss(groups, style, hook)).pipe(
				Effect.andThen(run(job, CAPTIONS_ASS)),
			);
		},
	};
};

export const ffmpegRendererLayer = Layer.effect(
	Renderer,
	ProviderEnv.useSync((ctx) => renderer(ctx, ctx.config.render?.text ?? "ass")),
);
