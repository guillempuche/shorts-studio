// `audio transcribe`: a transcript of the post's audio, with a time for every word. The words
// set the beats and the captions. The language is detected for each file unless `--language`
// forces one. Forcing helps when a video opens with music or a phrase in another language.

import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { audioAmount } from "@shorts-studio/domain/models";
import {
	agentStep,
	checkLanguage,
	fail,
	fileHash,
	hashOf,
	requireKey,
	writeJsonFile,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	defineOperation,
	p,
	postDir,
	type RunMode,
	readPost,
	readTranscript,
	refuseArchived,
	TRANSCRIPT_FILE,
	Transcript,
	updatePost,
	withRequestSlot,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { Transcriber } from "../audio/ports.ts";
import { Budget, budgetFor, budgetLine, paidCall, settingsRefusal } from "../ledger.ts";
import { chooseModel, costOf } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { NextFields, nextAfterDryRun, nextOf } from "./post.ts";

/** A minute of transcription, for speech that isn't there yet. */
export const transcribeMinutePrice = Effect.fn("transcribeMinutePrice")(function* (ctx: Context) {
	const model = yield* chooseModel(ctx, yield* Transcriber, "transcribe");
	return roundUsd(costOf(model, audioAmount(model, 60)).usd);
});

export const audioTranscribe = defineOperation({
	name: "audio_transcribe",
	description:
		"Transcribe the post's audio with a timestamp for each word, using the transcription provider in config.json (Together's Whisper large-v3 by default). Skips the work when the transcript is already up to date. Detects the language unless you pass one. Its cost, by the minute of audio, counts toward the spending caps.",
	params: {
		post: p.string("Post slug"),
		language: p.optional(
			p.string("Two-letter language code (es, en, ca…) to use instead of detecting it"),
		),
		force: p.boolean("Transcribe again even if the transcript is up to date"),
	},
	output: Schema.Struct({
		file: Schema.String,
		language: Schema.String,
		words: Schema.Int,
		skipped: Schema.Boolean,
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		/** On a dry run: whether the estimate fits the caps, and what's left under each. */
		budget: Schema.optionalKey(Budget),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	needsYes: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: true },
	run: Effect.fn("audio_transcribe")(function* (input, ctx, mode: RunMode) {
		yield* checkLanguage(input.language);

		const post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "audio transcribe");
		if (post.audio === undefined) {
			return yield* fail(
				"not-found",
				`${input.post} has no audio.`,
				`Import it first: source import --post ${input.post} --file <audio> --origin mine --kind speech`,
			);
		}

		const dir = postDir(ctx, input.post);
		const file = join(dir, TRANSCRIPT_FILE);
		const transcriber = yield* Transcriber;
		const model = yield* chooseModel(ctx, transcriber, "transcribe");
		const inputHash = hashOf(
			post.audio.hash,
			transcriber.provider,
			model.name,
			input.language ?? "auto",
		);
		if (!input.force && post.transcript?.inputHash === inputHash && existsSync(file)) {
			const saved = yield* readTranscript(ctx, input.post);
			return {
				file,
				language: post.transcript.language,
				words: saved.words.length,
				skipped: true,
				estimateUsd: 0,
				dryRun: mode.dryRun,
				...(yield* nextOf(ctx, post)),
			};
		}

		const cost = costOf(model, audioAmount(model, post.audio.durationSec));
		const estimateUsd = roundUsd(cost.usd);
		if (mode.dryRun) {
			const budget = yield* budgetFor(
				ctx,
				{ post: input.post, usd: cost.usd },
				{ plannedUsd: mode.plannedUsd, keys: transcriber.keys },
			);
			return {
				file,
				language: input.language ?? "auto",
				words: 0,
				skipped: false,
				estimateUsd,
				dryRun: true,
				budget,
				// The real run is the same call without `dryRun`; transcription needs no `--yes`.
				...nextAfterDryRun(
					budget,
					agentStep("audio_transcribe", {
						post: input.post,
						...(input.language === undefined ? {} : { language: input.language }),
						...(input.force ? { force: true } : {}),
					}),
				),
			};
		}

		// Fail before anything is reserved, in the order its dry run checks: the settings, when
		// there's something to pay for, then the key.
		const refusal = cost.usd > 0 ? settingsRefusal(ctx) : undefined;
		if (refusal !== undefined) return yield* refusal;
		yield* Effect.forEach(transcriber.keys, (key) => requireKey(ctx, key), { discard: true });
		ctx.log(`Transcribing ${post.audio.durationSec.toFixed(0)} s of audio…`);
		// The reservation and the call hold one of the provider's request slots together.
		const transcript = yield* withRequestSlot(
			ctx,
			transcriber.provider,
			"audio transcribe",
			input.post,
			paidCall(
				ctx,
				{ ...cost, post: input.post, note: "transcript" },
				transcriber.transcribe(model, join(dir, post.audio.file), input.language),
			),
		);

		// The audio that was transcribed, not `current`'s: if new audio came in meanwhile, this
		// transcript counts as out of date.
		const audioHash = post.audio.hash;
		// Its words and its record go in together: a run that stops between them would leave the
		// words of one audio under the record of another.
		const staged = `${file}.${randomUUID()}.tmp`;
		const updated = yield* Effect.gen(function* () {
			yield* writeJsonFile(staged, Transcript, transcript);
			const hash = yield* fileHash(staged);
			return yield* updatePost(
				ctx,
				input.post,
				"audio transcribe",
				(current) =>
					Effect.succeed({
						...current,
						transcript: {
							file: TRANSCRIPT_FILE,
							hash,
							inputHash,
							provider: transcriber.provider,
							model: model.name,
							language: transcript.language,
							audioHash,
						},
					}),
				[{ staged, file }],
			);
		}).pipe(Effect.ensuring(Effect.sync(() => rmSync(staged, { force: true }))));
		return {
			file,
			language: transcript.language,
			words: transcript.words.length,
			skipped: false,
			estimateUsd,
			dryRun: false,
			...(yield* nextOf(ctx, updated)),
		};
	}),
	render: (o) =>
		o.skipped
			? `Transcript is up to date (${o.language}).\nNext: ${o.next}`
			: o.dryRun
				? `Would transcribe the audio (~${usd(o.estimateUsd)}); nothing was spent.${o.budget === undefined ? "" : ` ${budgetLine(o.budget)}`}\nNext: ${o.next}`
				: `Transcribed ${o.words} words (${o.language}) to ${o.file}\nNext: ${o.next}`,
});
