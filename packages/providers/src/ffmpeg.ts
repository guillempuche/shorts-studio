// ffmpeg and ffprobe: reading durations, converting audio and rendering videos. ASS captions
// need an ffmpeg built with libass; Takumi draws the text itself, so any ffmpeg does then.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { toAss } from "@shorts-studio/domain/captions";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import type { Check } from "@shorts-studio/kernel";
import {
	type AudioJoin,
	attempt,
	brokenToolDetail,
	brokenToolFix,
	fail,
	failWith,
	findOnPath,
	firstLine,
	MediaTools,
	missingToolDetail,
	missingToolFix,
	noLibassFix,
	noLibassTakumiFix,
	pipeFrames,
	tryRun,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { framesOf, isFile, type ProviderContext, ProviderEnv } from "@shorts-studio/manifest";
import {
	type DraftJob,
	type DraftText,
	type OverlayJob,
	Renderer,
	ShippedFonts,
	type StillJob,
	type TextRenderer,
} from "@shorts-studio/usecases/render/ports";
import { Effect, Layer, Stream } from "effect";
import { assFontsCheck, assFontsFolder } from "./ass-fonts.ts";
import {
	ASS_VERSION,
	overlayArgs,
	RENDERER_VERSION,
	renderArgs,
	stillArgs,
	type TextInput,
} from "./ffmpeg-render.ts";
import { raiseFilter, voiceLevelArgs, voiceLevelOf } from "./ffmpeg-voice-level.ts";
import { shippedFontsLayer } from "./shipped-fonts.ts";
import { MISSING_TAKUMI_FIX, TextLayers, takumiLayer } from "./takumi.ts";

/**
 * Runs ffmpeg or ffprobe to the end, in `cwd` when given. Only a tool that can't start fails
 * here, as `missing-tool`; a tool that ran but refused the job is for the caller to judge.
 */
export const runTool = (
	ctx: ProviderContext,
	tool: "ffmpeg" | "ffprobe",
	args: ReadonlyArray<string>,
	cwd?: string,
) =>
	attempt(
		(signal) => ctx.run(tool, args, cwd === undefined ? { signal } : { signal, cwd }),
		failWith("missing-tool", "Check that ffmpeg and ffprobe work: doctor"),
	);

/** What ffmpeg said when it refused a job: the last lines of its stderr, where the reason is. */
const refusalOf = (stderr: string, code: number | null): string =>
	stderr.trim().split("\n").slice(-5).join("\n") || `ffmpeg exited with ${code}`;

/**
 * Runs ffmpeg, in `cwd` when given (relative paths resolve there). A refusal is `failed`, with
 * the last lines of its stderr, where the reason is.
 */
export const runFfmpeg = Effect.fnUntraced(function* (
	ctx: ProviderContext,
	cwd: string | undefined,
	args: ReadonlyArray<string>,
	fix: string,
) {
	const result = yield* runTool(ctx, "ffmpeg", args, cwd);
	if (result.code !== 0) {
		return yield* fail("failed", refusalOf(result.stderr, result.code), fix);
	}
});

/** The `max_volume` ffmpeg's volumedetect prints, in dBFS; -inf (pure zeros) as -Infinity. */
export const peakOf = (stderr: string): number | undefined => {
	const match = /max_volume:\s*(-?inf|-?[\d.]+) dB/.exec(stderr);
	if (match?.[1] === undefined) return undefined;
	return match[1].endsWith("inf") ? Number.NEGATIVE_INFINITY : Number.parseFloat(match[1]);
};

/** Where a tool that ran came from, for its row: its path and the setting, or where PATH found it. */
export const ranFrom = (ctx: ProviderContext, name: "ffmpeg" | "ffprobe"): string => {
	const source = ctx.tool(name);
	if (source.from !== "PATH") return `${source.path}, from ${source.from}`;
	return findOnPath(name, ctx.host, isFile) ?? "on PATH";
};

const missingRow = (ctx: ProviderContext, name: "ffmpeg" | "ffprobe"): Check => {
	const source = ctx.tool(name);
	const fix = missingToolFix(ctx.host, source, `tools.${name}`);
	return {
		name,
		status: "fail",
		detail: missingToolDetail(ctx.host, source),
		fix: name === "ffprobe" && source.problem === undefined ? `It comes with ffmpeg. ${fix}` : fix,
	};
};

/** The row of a tool that started but exited with an error, so it's there and broken. */
const brokenRow = (
	ctx: ProviderContext,
	name: "ffmpeg" | "ffprobe",
	result: { readonly code: number | null; readonly stderr: string },
): Check => ({
	name,
	status: "fail",
	detail: brokenToolDetail(ranFrom(ctx, name), result),
	fix: brokenToolFix(ctx.host, `tools.${name}`),
});

/**
 * Runs `name -version` for its row: a path the settings got wrong fails before anything runs,
 * since it may still start from one folder (a bare name, a relative path) and not from another.
 */
const versionOf = async (
	ctx: ProviderContext,
	name: "ffmpeg" | "ffprobe",
): Promise<{ readonly row: Check } | { readonly version: string }> => {
	if (ctx.tool(name).problem !== undefined) return { row: missingRow(ctx, name) };
	const result = await tryRun(ctx, name, ["-hide_banner", "-version"]);
	if (result === undefined) return { row: missingRow(ctx, name) };
	if (result.code !== 0) return { row: brokenRow(ctx, name, result) };
	return { version: firstLine(result.stdout) };
};

const ffmpegCheck = async (ctx: ProviderContext, text: TextRenderer): Promise<Check> => {
	const ran = await versionOf(ctx, "ffmpeg");
	if ("row" in ran) return ran.row;
	const filters = await tryRun(ctx, "ffmpeg", ["-hide_banner", "-filters"]);
	const hasSubtitles = filters?.stdout.includes(" subtitles ") ?? false;
	const found = `${ran.version} (${ranFrom(ctx, "ffmpeg")})`;
	if (hasSubtitles) return { name: "ffmpeg", status: "ok", detail: found };
	// Takumi draws the text itself, so only ASS captions need libass.
	return text === "takumi"
		? {
				name: "ffmpeg",
				status: "warn",
				detail: `${found}, without libass: fine while Takumi draws the text`,
				fix: noLibassTakumiFix(ctx.host),
			}
		: {
				name: "ffmpeg",
				status: "fail",
				detail: `${found}, without the subtitles filter (no libass), which ASS captions need`,
				fix: noLibassFix(ctx.host),
			};
};

const ffprobeCheck = async (ctx: ProviderContext): Promise<Check> => {
	const ran = await versionOf(ctx, "ffprobe");
	if ("row" in ran) return ran.row;
	return { name: "ffprobe", status: "ok", detail: `${ran.version} (${ranFrom(ctx, "ffprobe")})` };
};

const mediaTools = (ctx: ProviderContext): MediaTools["Service"] => ({
	provider: "ffmpeg",
	keys: [],
	checks: Effect.promise(() =>
		Promise.all([ffmpegCheck(ctx, ctx.config.render?.text ?? "ass"), ffprobeCheck(ctx)]),
	),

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

	voiceLevel: Effect.fn("ffmpeg.voiceLevel")(function* (file: string) {
		const result = yield* runTool(ctx, "ffmpeg", voiceLevelArgs(file));
		const level = voiceLevelOf(result);
		if (result.code !== 0 || level === undefined) {
			return yield* fail(
				"failed",
				`ffmpeg couldn't measure how loud ${file} is: ${refusalOf(result.stderr, result.code)}`,
				"Check that the file is audio ffmpeg can read.",
			);
		}
		return level;
	}),

	extractAudio: (input, output, raiseDb = 0) =>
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
				...(raiseDb === 0 ? [] : ["-af", raiseFilter(raiseDb)]),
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

	joinAudio: (job) =>
		runFfmpeg(
			ctx,
			undefined,
			joinArgs(job),
			"Check that each piece is audio ffmpeg can read, and ffmpeg with doctor.",
		),

	play: Effect.fn("ffmpeg.play")(function* (file: string) {
		// macOS ships afplay; elsewhere ffplay comes with ffmpeg.
		const [player, args] =
			process.platform === "darwin"
				? (["afplay", [file]] as const)
				: (["ffplay", ["-nodisp", "-autoexit", "-loglevel", "error", file]] as const);
		const result = yield* attempt(
			(signal) => ctx.run(player, args, { signal }),
			failWith(
				"missing-tool",
				`Install ${player} to listen here, or open the sample's address in a browser.`,
			),
		);
		if (result.code !== 0) {
			return yield* fail(
				"failed",
				`${player} couldn't play ${file}: ${firstLine(result.stderr)}`,
				"Open the sample's address in a browser instead.",
			);
		}
	}),
});

/** Every joined piece is resampled to one format first, so `concat` takes them all. */
const JOIN_FORMAT = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";

/**
 * ffmpeg's arguments to join `job`'s pieces and silences, in order, into one AAC file at one
 * loudness (one pass of `loudnorm`, true peak at −1 dBTP), so voices from different requests or
 * providers sound alike.
 */
export const joinArgs = (job: AudioJoin): ReadonlyArray<string> => {
	const inputs = job.parts.flatMap((part) =>
		"file" in part
			? ["-i", part.file]
			: ["-f", "lavfi", "-t", String(part.silenceSec), "-i", "anullsrc=r=44100:cl=stereo"],
	);
	const pieces = job.parts.map((_, i) => `[${i}:a]${JOIN_FORMAT}[p${i}]`);
	const joined = `${job.parts.map((_, i) => `[p${i}]`).join("")}concat=n=${job.parts.length}:v=0:a=1[joined]`;
	const level = `[joined]loudnorm=I=${job.lufs}:TP=-1:LRA=11,${JOIN_FORMAT}[out]`;
	return [
		...["-hide_banner", "-loglevel", "error", "-y", ...inputs],
		...["-filter_complex", [...pieces, joined, level].join(";")],
		...["-map", "[out]", "-c:a", "aac", "-b:a", "192k", job.output],
	];
};

export const ffmpegLayer = Layer.effect(MediaTools, ProviderEnv.useSync(mediaTools));

/** The ASS file the captions are burned in from, written into the post folder. */
const CAPTIONS_ASS = "captions.ass";

/** Whether a job draws anything over the beats. */
const hasText = (text: DraftText | undefined): text is DraftText =>
	text !== undefined && (text.groups.length > 0 || shownHook(text.hook) !== undefined);

const totalFrames = (beats: DraftJob["beats"]): number =>
	beats.reduce((sum, beat) => sum + framesOf(beat), 0);

/**
 * `doctor`'s Takumi row. Slides, covers and previews need Takumi whatever draws the captions, so
 * it's always checked: a failure when it draws them, a warning otherwise.
 */
const takumiCheck = (layers: TextLayers["Service"], text: TextRenderer): Effect.Effect<Check> =>
	layers.probe.pipe(
		Effect.map((detail): Check => ({ name: "takumi", status: "ok", detail })),
		Effect.catch((error) =>
			Effect.succeed<Check>(
				text === "takumi"
					? {
							name: "takumi",
							status: "fail",
							detail: error.message,
							fix: error.fix,
							code: "missing-tool",
						}
					: {
							name: "takumi",
							status: "warn",
							detail: `${error.message} Captions use ASS, but slides, covers and previews can't be drawn.`,
							// Setting render.text to ass, the fix for drawing captions, is done already.
							fix:
								error.fix === MISSING_TAKUMI_FIX
									? "Use a machine Takumi ships a build for (macOS, Linux or Windows on x64 or arm64)."
									: error.fix,
						},
			),
		),
	);

/**
 * ffmpeg renders every draft and clip: the beats, their motion and the audio. With `ass`, libass
 * burns in the captions in the same run, from a `captions.ass` written beside the post. With
 * `takumi`, Takumi draws the text band frame by frame into the same run's stdin. A job with no
 * text needs no text renderer, so CapCut clips render whatever `render.text` says.
 */
export const makeRenderer = (
	ctx: ProviderContext,
	text: TextRenderer,
	layers: TextLayers["Service"],
	shipped: ShippedFonts["Service"],
): Renderer["Service"] => {
	const fix = "Check ffmpeg with doctor (it needs libass), then run it again.";
	const renderDraft = (job: DraftJob, input: TextInput) =>
		runFfmpeg(ctx, job.cwd, renderArgs(job.beats, job.audio, input, job.output, job.music), fix);

	const startFfmpeg = (cwd: string, args: ReadonlyArray<string>) =>
		Effect.tryPromise({
			try: () => ctx.startPiped("ffmpeg", args, { cwd }),
			catch: () => fail("missing-tool", "ffmpeg didn't start.", "Check that ffmpeg works: doctor"),
		});

	/** Runs ffmpeg with the text layer on its stdin. Exit 0 is success, even before the last frame. */
	const runWithLayer = (
		cwd: string,
		args: ReadonlyArray<string>,
		layerText: DraftText,
		frames: number,
	) =>
		pipeFrames(startFfmpeg(cwd, args), layers.frames(layerText, frames)).pipe(
			Effect.flatMap(({ code, stderrTail }) =>
				code === 0 ? Effect.void : Effect.fail(fail("failed", refusalOf(stderrTail, code), fix)),
			),
		);

	const drawWithAss = Effect.fnUntraced(function* (job: DraftJob, draftText: DraftText) {
		const fontsDir = yield* assFontsFolder(ctx.paths.cache, draftText.fonts);
		const { groups, style, hook, fonts } = draftText;
		yield* writeFileAtomic(
			join(job.cwd, CAPTIONS_ASS),
			toAss(groups, style, hook, fonts.assFamily),
		);
		yield* renderDraft(job, { kind: "ass", file: CAPTIONS_ASS, fontsDir });
	});

	const drawWithTakumi = (job: DraftJob, draftText: DraftText) =>
		runWithLayer(
			job.cwd,
			renderArgs(
				job.beats,
				job.audio,
				{ kind: "layer", band: layers.band(draftText) },
				job.output,
				job.music,
			),
			draftText,
			totalFrames(job.beats),
		);

	/** A still's ASS goes in a folder of its own: a draft render may be writing the post's. */
	const stillWithAss = (job: StillJob, draftText: DraftText) =>
		Effect.scoped(
			Effect.gen(function* () {
				const fontsDir = yield* assFontsFolder(ctx.paths.cache, draftText.fonts);
				const dir = yield* Effect.acquireRelease(
					Effect.sync(() => mkdtempSync(join(tmpdir(), "shorts-still-"))),
					(made) => Effect.sync(() => rmSync(made, { recursive: true, force: true })),
				);
				const { groups, style, hook, fonts } = draftText;
				yield* writeFileAtomic(
					join(dir, CAPTIONS_ASS),
					toAss(groups, style, hook, fonts.assFamily),
				);
				// Run in that folder, so no temporary path goes inside a filter argument.
				yield* runFfmpeg(
					ctx,
					dir,
					stillArgs(
						job.picture,
						{ kind: "ass", file: CAPTIONS_ASS, fontsDir },
						job.frame,
						job.width,
						job.output,
					),
					fix,
				);
			}),
		);

	const stillWithTakumi = (job: StillJob, draftText: DraftText) =>
		Effect.gen(function* () {
			const band = layers.band(draftText);
			const pixels = yield* layers.at(draftText, job.frame);
			const args = stillArgs(
				job.picture,
				{ kind: "layer", band },
				job.frame,
				job.width,
				job.output,
			);
			const { code, stderrTail } = yield* pipeFrames(
				startFfmpeg(dirname(job.output), args),
				Stream.make(pixels),
			);
			if (code !== 0) return yield* fail("failed", refusalOf(stderrTail, code), fix);
		});

	return {
		provider: "ffmpeg",
		keys: [],
		checks: Effect.all([takumiCheck(layers, text), assFontsCheck(ctx, text, shipped)]),
		videoVersion: RENDERER_VERSION,
		text,
		textVersion: Effect.succeed(text === "ass" ? ASS_VERSION : layers.version),
		render: Effect.fn("ffmpeg.render")(function* (job: DraftJob) {
			if (!hasText(job.text)) return yield* renderDraft(job, { kind: "none" });
			return yield* text === "ass" ? drawWithAss(job, job.text) : drawWithTakumi(job, job.text);
		}),
		still: Effect.fn("ffmpeg.still")(function* (job: StillJob) {
			if (!hasText(job.text)) {
				return yield* runFfmpeg(
					ctx,
					dirname(job.output),
					stillArgs(job.picture, { kind: "none" }, job.frame, job.width, job.output),
					fix,
				);
			}
			return yield* text === "ass" ? stillWithAss(job, job.text) : stillWithTakumi(job, job.text);
		}),
		renderOverlay: Effect.fn("ffmpeg.renderOverlay")(function* (job: OverlayJob) {
			if (text !== "takumi") {
				return yield* fail(
					"usage",
					"Only Takumi draws the text as a layer of its own.",
					'Set render.text to "takumi" and render the draft again.',
				);
			}
			return yield* runWithLayer(
				job.cwd,
				overlayArgs(layers.band(job.text), job.output),
				job.text,
				job.frames,
			);
		}),
	};
};

export const ffmpegRendererLayer = Layer.effect(
	Renderer,
	Effect.gen(function* () {
		const ctx = yield* ProviderEnv;
		const layers = yield* TextLayers;
		const shipped = yield* ShippedFonts;
		return makeRenderer(ctx, ctx.config.render?.text ?? "ass", layers, shipped);
	}),
).pipe(Layer.provide([takumiLayer, shippedFontsLayer]));
