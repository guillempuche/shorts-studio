// Voices on Fish Audio (docs.fish.audio): text to speech and its public voice library. Speech is
// synchronous, as on ElevenLabs. Fish bills by the UTF-8 byte, so an accented letter costs two,
// and its voices need no adding to the account.

import type { Model } from "@shorts-studio/domain/models";
import {
	type FoundVoice,
	type SpeakJob,
	VoiceMaker,
	type VoiceQuery,
} from "@shorts-studio/usecases/audio/ports";
import { requireKey } from "@shorts-studio/usecases/inputs";
import type { KeySpec } from "@shorts-studio/usecases/run-context";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import {
	addressChecks,
	audioOf,
	audioReplyOf,
	failureOf,
	type PaidService,
	PLAIN_ERRORS,
	ProviderEnv,
	providerFailure,
} from "./env.ts";

// Each on one line: the worktree sandbox finds paid services and keys by reading these lines.
export const FISH_KEY: KeySpec = { env: "FISH_API_KEY", keychain: "fish-audio-key" };
const FISH: PaidService = { id: "fish-audio", name: "Fish Audio", key: FISH_KEY };
const BASE_URL = "https://api.fish.audio";

/** How long one paid call may take: the audio is made while the request waits. */
const SPEAK_TIMEOUT = "3 minutes";
const SEARCH_TIMEOUT = "30 seconds";

/** Fish Audio's voice models, priced per million UTF-8 bytes on its pricing page. */
export const FISH_MODELS = {
	"s3-pro": {
		provider: "fish-audio",
		job: "voice",
		endpoint: "s3-pro",
		billedBy: "byte",
		usdPerUnit: 0.000015,
		priceChecked: "2026-12-05",
		voice: { maxChars: 2000 },
	},
} satisfies Record<string, Model>;

const Library = Schema.Struct({
	items: Schema.Array(
		Schema.Struct({
			_id: Schema.String,
			title: Schema.String,
			languages: Schema.optionalKey(Schema.Array(Schema.String)),
			tags: Schema.optionalKey(Schema.Array(Schema.String)),
			samples: Schema.optionalKey(
				Schema.Array(Schema.Struct({ audio: Schema.optionalKey(Schema.String) })),
			),
		}),
	),
});

export const fishLayer = Layer.effect(
	VoiceMaker,
	Effect.gen(function* () {
		const env = yield* ProviderEnv;
		const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
		const base = env.endpoints[FISH.id] ?? BASE_URL;

		const search = Effect.fn("fish.search")(function* (query: VoiceQuery) {
			const key = yield* requireKey(env, FISH_KEY);
			const reply = yield* HttpClientRequest.get(`${base}/model`).pipe(
				HttpClientRequest.bearerToken(key),
				HttpClientRequest.setUrlParams({
					page_size: String(query.limit),
					sort_by: "score",
					...(query.text === undefined ? {} : { title: query.text }),
					...(query.language === undefined ? {} : { language: query.language }),
				}),
				http.execute,
				Effect.flatMap(HttpClientResponse.schemaBodyJson(Library)),
				Effect.timeout(SEARCH_TIMEOUT),
				// A search costs nothing, so its failure never speaks of cost.
				Effect.catch(failureOf(FISH, "free", PLAIN_ERRORS)),
			);
			return reply.items.slice(0, query.limit).map(
				(item): FoundVoice => ({
					voiceId: item._id,
					name: item.title,
					languages: item.languages ?? [],
					tags: item.tags ?? [],
					previewUrl: item.samples?.find((sample) => sample.audio !== undefined)?.audio,
					ownerId: undefined,
				}),
			);
		});

		const speak = Effect.fn("fish.speak")(function* (model: Model, job: SpeakJob) {
			const key = yield* requireKey(env, FISH_KEY);
			const bytes = yield* HttpClientRequest.post(`${base}/v1/tts`).pipe(
				HttpClientRequest.bearerToken(key),
				HttpClientRequest.setHeader("model", model.endpoint),
				HttpClientRequest.bodyJsonUnsafe({
					// A model added in config.json can add fields, but not change what's said or how fast.
					...model.options,
					text: job.text,
					reference_id: job.voiceId,
					format: "mp3",
					prosody: { speed: job.speed },
				}),
				http.execute,
				Effect.flatMap(audioReplyOf),
				Effect.timeout(SPEAK_TIMEOUT),
				Effect.catch(providerFailure(FISH)),
			);
			return yield* audioOf(FISH, PLAIN_ERRORS)(bytes);
		});

		return VoiceMaker.of({
			provider: FISH.id,
			keys: [FISH_KEY],
			checks: Effect.succeed(addressChecks(env, FISH.id)),
			models: FISH_MODELS,
			defaultModel: "s3-pro",
			search,
			// Fish speaks any public voice by its id.
			addToAccount: (voice) => Effect.succeed(voice.voiceId),
			speak,
		});
	}),
);
