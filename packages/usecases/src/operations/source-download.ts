// Saved collections: reels and TikToks you saved from others, kept under `<posts>/saved/<name>/`
// (urls.txt, downloaded.txt, audio/, transcripts/), and single reels downloaded into a post.
//
// Downloads keep a list of what was downloaded, so running again fetches only new posts. They
// are CLI-only. Both use your browser session, so an agent may fetch the one link you gave it, but a
// collection is yours to download: it goes through many posts. Platform terms and rights are your
// responsibility.

import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { audioAmount } from "@shorts-studio/domain/models";
import {
	agentStep,
	checkLanguage,
	ErrorReport,
	ensureDir,
	fail,
	failBecause,
	fileStep,
	inputFile,
	MediaTools,
	NextStep,
	OverBudget,
	readText,
	reportOf,
	requireKey,
	type ShortsError,
	typed,
	userStep,
	writeFileAtomic,
	writeJsonFile,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	defineOperation,
	Kind,
	Origin,
	p,
	postDir,
	type RunMode,
	readPost,
	refuseArchived,
	SoundWarningField,
	soundWarningLines,
	Transcript,
	withRequestSlot,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { Downloader, Transcriber } from "../audio/ports.ts";
import { RecordingWarningField, recordingWarningLines } from "../audio/recording.ts";
import { Budget, budgetFor, budgetLine, paidCall, settingsRefusal } from "../ledger.ts";
import { LengthWarningsField, lengthWarningLines } from "../length-warnings.ts";
import { chooseModel, costOf } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { nextAfterDryRun } from "./post.ts";
import { replacesAudio, sourceImport } from "./source.ts";

const COLLECTION_NAME = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** A saved collection's transcript also says which model made it, so old ones can be found. */
const SavedTranscript = Schema.Struct({ ...Transcript.fields, model: Schema.String });

export const savedPath = (ctx: Context, collection: string): string =>
	join(ctx.paths.posts, "saved", collection);

const checkCollection = (name: string): Effect.Effect<string, ShortsError> =>
	COLLECTION_NAME.test(name)
		? Effect.succeed(name)
		: Effect.fail(
				fail(
					"usage",
					`"${name}" isn't a valid collection name.`,
					"Use lowercase letters, digits and dashes, e.g. sm-awareness.",
				),
			);

const downloadFix =
	"Common causes: not logged in to the platform in the browser named in download.cookiesFromBrowser, a private or deleted post, a photo post with no audio, a rate limit (wait, then run it again), or an old yt-dlp (doctor says how to update it).";

/** A download that brought nothing, as `what` says, with what yt-dlp printed about it. */
const downloadFailed = (what: string, errors: string): ShortsError =>
	fail("provider", `${what}:\n${errors || "yt-dlp printed no error."}`, downloadFix);

// No downloaded.txt yet means nothing downloaded yet.
const countDownloaded = (dir: string): Effect.Effect<number, ShortsError> =>
	readText(join(dir, "downloaded.txt"), "Run the download again.").pipe(
		Effect.catchReason("ShortsError", "NotFound", () => Effect.succeed("")),
		Effect.map((text) => text.split("\n").filter((line) => line.trim() !== "").length),
	);

export const sourceDownload = defineOperation({
	name: "source_download",
	description:
		"Download audio with yt-dlp: every URL in a saved collection's urls.txt (--collection), or one URL into a post (--url with --post). Running it again fetches only what's new. CLI only.",
	params: {
		collection: p.optional(
			p.string("Saved collection under <posts>/saved/ whose urls.txt to download"),
		),
		url: p.optional(p.string("One reel or TikTok URL (with --post)")),
		post: p.optional(p.string("Post to import the downloaded audio into (with --url)")),
		origin: p.optional(
			p.literals(Origin.literals, "Who made the audio, for --url (default: others)"),
		),
		kind: p.optional(p.literals(Kind.literals, "speech or music, for --url (default: speech)")),
	},
	output: Schema.Struct({
		downloaded: Schema.Int,
		failed: Schema.Boolean,
		dir: Schema.String,
		/** All the import's, when a URL was downloaded into a post. */
		...LengthWarningsField,
		...SoundWarningField,
		...RecordingWarningField,
		next: Schema.String,
		/** The imported post's steps, when a URL was downloaded into a post. */
		nextSteps: Schema.optionalKey(Schema.Array(NextStep)),
	}),
	surface: "cli-only",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: true },
	needsFullSlug: (_, post) => replacesAudio(post),
	run: Effect.fn("source_download")(function* (input, ctx, mode) {
		const downloader = yield* Downloader;
		if (input.collection !== undefined) {
			const name = yield* checkCollection(input.collection);
			const dir = savedPath(ctx, name);
			const urlsFile = yield* inputFile(
				join(dir, "urls.txt"),
				"Collect the post URLs first (see docs/getting-started.md), one per line.",
			);
			const urls = (yield* readText(urlsFile, "Check that urls.txt can be read.")).split("\n");
			if (!urls.some((line) => line.trim() !== "" && !line.trim().startsWith("#"))) {
				return yield* fail(
					"not-found",
					`${urlsFile} holds no URL.`,
					"Put the post URLs in urls.txt, one per line; a line starting with # is skipped.",
				);
			}
			const downloadedBefore = yield* countDownloaded(dir);
			ctx.log(`Downloading ${name} (pausing 5–15 s between posts)…`);
			const result = yield* downloader.downloadList({
				cwd: dir,
				urlsFile: "urls.txt",
				archiveFile: "downloaded.txt",
				output: "audio/%(id)s.%(ext)s",
			});
			if (!result.ok) ctx.log(result.errors);
			const downloaded = (yield* countDownloaded(dir)) - downloadedBefore;
			// Nothing came down: that's a failure, like a single URL's, not a result to read.
			if (!result.ok && downloaded === 0) {
				return yield* downloadFailed(`Nothing new could be downloaded into ${dir}`, result.errors);
			}
			return {
				downloaded,
				failed: !result.ok,
				dir,
				next: result.ok
					? `source transcribe --collection ${name}`
					: `${downloadFix} Then run it again to retry.`,
			};
		}

		if ((input.url === undefined) !== (input.post === undefined)) {
			return yield* fail(
				"usage",
				input.url === undefined
					? "--post needs --url: the URL to download into it."
					: "--url needs --post: the post to import it into.",
				"Pass --url <url> with --post <slug>, or --collection <name>.",
			);
		}
		if (input.url !== undefined && input.post !== undefined) {
			yield* refuseArchived(yield* readPost(ctx, input.post), "source download");
			const audioDir = join(postDir(ctx, input.post), "audio");
			yield* ensureDir(audioDir);
			const dir = yield* fileStep(
				() => mkdtempSync(join(audioDir, "download-")),
				`Check that ${audioDir} is writable, then run it again.`,
			);
			const result = yield* downloader.downloadOne({
				cwd: dir,
				url: input.url,
				output: "%(id)s.%(ext)s",
			});
			const file = (yield* fileStep(
				() => readdirSync(dir),
				`Check that ${dir} is readable, then run it again.`,
			)).find((name) => name.endsWith(".mp3"));
			if (!result.ok) {
				return yield* downloadFailed(`Couldn't download ${input.url}`, result.errors);
			}
			// yt-dlp succeeded, so what it printed is warnings at most, not the reason.
			if (file === undefined) {
				return yield* fail(
					"provider",
					`yt-dlp finished, but ${input.url} left no audio.`,
					`${downloadFix} Your own yt-dlp settings can cause it too, such as a filter or another output folder.`,
				);
			}
			const { next, nextSteps, lengthWarnings, soundWarning, recordingWarning } =
				yield* sourceImport.run(
					{
						post: input.post,
						file: join(dir, file),
						origin: input.origin ?? "others",
						kind: input.kind ?? "speech",
					},
					ctx,
					mode,
				);
			return {
				downloaded: 1,
				failed: false,
				dir,
				...(lengthWarnings === undefined ? {} : { lengthWarnings }),
				...(soundWarning === undefined ? {} : { soundWarning }),
				...(recordingWarning === undefined ? {} : { recordingWarning }),
				next,
				nextSteps,
			};
		}

		return yield* fail(
			"usage",
			"Nothing to download.",
			"Pass --collection <name>, or --url <url> with --post <slug>.",
		);
	}),
	render: (o) =>
		[
			`${o.failed ? "Some downloads failed. " : ""}Downloaded ${o.downloaded} new into ${o.dir}`,
			...lengthWarningLines(o.lengthWarnings),
			...soundWarningLines(o.soundWarning),
			...recordingWarningLines(o.recordingWarning),
			`Next: ${o.next}`,
		].join("\n"),
});

export const sourceTranscribe = defineOperation({
	name: "source_transcribe",
	description:
		"Transcribe every downloaded audio file in a saved collection, with a time for each word (transcripts/<id>.json and .txt). Skips files already transcribed. Detects the language unless you pass one. Its cost, by the minute of audio, counts toward the spending caps as saved/<collection>.",
	params: {
		collection: p.string("Saved collection under <posts>/saved/"),
		language: p.optional(p.string("Two-letter language code to force (es, en, ca…)")),
	},
	output: Schema.Struct({
		transcribed: Schema.Int,
		skipped: Schema.Int,
		/** Each failed file and its error's message, as lines. */
		failed: Schema.Array(Schema.String),
		/** Each failed file with its error's code, message and fix. */
		failures: Schema.optionalKey(
			Schema.Array(Schema.Struct({ file: Schema.String, error: ErrorReport })),
		),
		/** Files left to transcribe; on a dry run, the ones the estimate covers. */
		toTranscribe: Schema.Int,
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		/** On a dry run: whether the estimate fits the caps, and what's left under each. */
		budget: Schema.optionalKey(Budget),
		/** After a dry run, and after a run with failed files: what to run next. */
		next: Schema.optionalKey(Schema.String),
		nextSteps: Schema.optionalKey(Schema.Array(NextStep)),
	}),
	surface: "cli-and-mcp",
	spends: true,
	needsYes: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("source_transcribe")(function* (input, ctx, mode: RunMode) {
		const name = yield* checkCollection(input.collection);
		yield* checkLanguage(input.language);
		const dir = savedPath(ctx, name);
		const audioDir = join(dir, "audio");
		if (!existsSync(audioDir)) {
			return yield* fail(
				"not-found",
				`No audio in ${dir}.`,
				`Ask the user to put the post URLs in ${join(dir, "urls.txt")}, one per line, then download them in their own terminal (CLI only): ${typed(`source download --collection ${name}`)}`,
				[
					userStep(
						`source download --collection ${name}`,
						"CLI only: it downloads with the user's own browser session, after they fill urls.txt",
					),
				],
			);
		}

		const transcriber = yield* Transcriber;
		const media = yield* MediaTools;
		const model = yield* chooseModel(ctx, transcriber, "transcribe");
		const files = (yield* fileStep(
			() => readdirSync(audioDir),
			`Check that ${audioDir} is a folder you can read.`,
		))
			.filter((f) => /\.(mp3|m4a|wav)$/i.test(f))
			.sort();
		const transcriptOf = (file: string, ext: string) =>
			join(dir, "transcripts", `${basename(file).replace(/\.[^.]+$/, "")}.${ext}`);
		const todo = files.filter((file) => !existsSync(transcriptOf(file, "json")));
		const costOfFile = (file: string) =>
			media
				.duration(join(audioDir, file))
				.pipe(Effect.map((seconds) => costOf(model, audioAmount(model, seconds))));

		// The same run without dryRun; transcription needs no `--yes`.
		const again = agentStep("source_transcribe", {
			collection: name,
			...(input.language === undefined ? {} : { language: input.language }),
		});

		if (mode.dryRun) {
			// A file whose length can't be read is listed as failed; the others are still estimated.
			// A missing ffprobe isn't one file's fault: it fails the dry run, as every file would.
			const [costs, unread] = yield* Effect.partition(todo, (file) =>
				costOfFile(file).pipe(Effect.mapError((error) => ({ file, error }))),
			);
			const missingTool = unread.find(({ error }) => error.code === "missing-tool");
			if (missingTool !== undefined) return yield* missingTool.error;
			const failures = unread.map(({ file, error }) => ({ file, error: reportOf(error) }));
			const estimateUsd = roundUsd(costs.reduce((sum, cost) => sum + cost.usd, 0));
			const budget = yield* budgetFor(
				ctx,
				{ post: `saved/${name}`, usd: estimateUsd },
				// The key matters only when there's a file to send.
				{ plannedUsd: mode.plannedUsd, keys: costs.length > 0 ? transcriber.keys : [] },
			);
			return {
				transcribed: 0,
				skipped: files.length - todo.length,
				failed: failures.map(({ file, error }) => `${file}: ${error.message}`),
				...(failures.length === 0 ? {} : { failures }),
				toTranscribe: costs.length,
				estimateUsd,
				dryRun: true,
				budget,
				// With nothing it could read, the real run would only fail the same files again.
				...(costs.length === 0 && failures.length > 0 ? {} : nextAfterDryRun(budget, again)),
			};
		}

		yield* ensureDir(join(dir, "transcripts"));
		if (todo.length > 0) {
			// Fail on a setting that can't be used, or a missing key, before any file is tried.
			const refusal = settingsRefusal(ctx);
			if (refusal !== undefined) return yield* refusal;
			yield* Effect.forEach(transcriber.keys, (key) => requireKey(ctx, key), { discard: true });
		}

		const transcribeOne = Effect.fn("transcribeOne")(function* (file: string) {
			ctx.log(`Transcribing ${file}…`);
			const audio = join(audioDir, file);
			const cost = yield* costOfFile(file);
			// The reservation and the call hold one of the provider's request slots together.
			const transcript = yield* withRequestSlot(
				ctx,
				transcriber.provider,
				"source transcribe",
				`saved/${name}`,
				paidCall(
					ctx,
					{ ...cost, post: `saved/${name}`, note: file },
					transcriber.transcribe(model, audio, input.language),
				),
			);
			yield* writeJsonFile(transcriptOf(file, "json"), SavedTranscript, {
				...transcript,
				model: model.name,
			});
			yield* writeFileAtomic(transcriptOf(file, "txt"), `${transcript.text}\n`);
			return cost.usd;
		});

		// Every file is tried. A failed one is listed, and the next run tries it again. Past a
		// spending cap, or with a provider that can't be reached, every later file would fail the
		// same way, so the run stops there instead. The transcripts already written stay.
		let transcribedSoFar = 0;
		const outcomes = yield* Effect.forEach(todo, (file) =>
			transcribeOne(file).pipe(
				Effect.tap(() => Effect.sync(() => transcribedSoFar++)),
				Effect.map((usd) => ({ usd })),
				Effect.catchIf(
					(error) => error.reason._tag !== "OverBudget" && error.reason._tag !== "NotSent",
					(error) => Effect.succeed({ file, error }),
				),
			),
		).pipe(
			Effect.catchReason("ShortsError", "OverBudget", (reason) =>
				Effect.fail(
					failBecause(
						new OverBudget({
							...reason,
							message: `${reason.message} Transcribed ${transcribedSoFar} of ${todo.length} files before the cap; they're kept.`,
						}),
					),
				),
			),
		);
		const failures = outcomes.flatMap((outcome) =>
			"error" in outcome ? [{ file: outcome.file, error: reportOf(outcome.error) }] : [],
		);
		return {
			transcribed: todo.length - failures.length,
			skipped: files.length - todo.length,
			failed: failures.map(({ file, error }) => `${file}: ${error.message}`),
			...(failures.length === 0
				? {}
				: {
						failures,
						next: again.cli ?? "",
						nextSteps: [{ ...again, note: "tries only the failed files again" }],
					}),
			toTranscribe: failures.length,
			estimateUsd: roundUsd(
				outcomes.reduce((sum, outcome) => sum + ("usd" in outcome ? outcome.usd : 0), 0),
			),
			dryRun: false,
		};
	}),
	render: (o) => {
		const failed = (o.failures ?? []).map(
			({ file, error }) => `  ✗ ${file}: ${error.message}\n    → ${error.fix}`,
		);
		return o.dryRun
			? [
					`Would transcribe ${o.toTranscribe} file${o.toTranscribe === 1 ? "" : "s"} (~${usd(o.estimateUsd)}), already done ${o.skipped}; nothing was spent.${o.budget === undefined ? "" : ` ${budgetLine(o.budget)}`}`,
					...(failed.length > 0 ? [`Can't read ${failed.length}:`, ...failed] : []),
					`Next: ${o.next}`,
				].join("\n")
			: [
					`Transcribed ${o.transcribed}, already done ${o.skipped}, failed ${o.failed.length}.`,
					...failed,
					...(o.next === undefined
						? []
						: [`Next: ${o.next}   (tries only the failed files again)`]),
				].join("\n");
	},
});
