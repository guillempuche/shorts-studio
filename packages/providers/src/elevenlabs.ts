// Voices and music on ElevenLabs (elevenlabs.io/docs/api-reference): text to speech, the shared
// voice library, and the music API. Both are synchronous: the audio comes back in the reply, and
// no request id lets a dropped answer be fetched again, so each call is paid once per send.
// Searching the library and adding a voice cost nothing, so their failures never speak of cost.

import type { Model } from "@shorts-studio/domain/models";
import type { KeySpec } from "@shorts-studio/kernel";
import { requireKey } from "@shorts-studio/kernel";
import {
	addressChecks,
	audioOf,
	audioReplyOf,
	failureOf,
	type PaidService,
	ProviderEnv,
} from "@shorts-studio/manifest";
import {
	type ComposeJob,
	type FoundVoice,
	MusicMaker,
	type SpeakJob,
	VoiceMaker,
	type VoiceQuery,
} from "@shorts-studio/usecases/audio/ports";
import { type Duration, Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { elevenLabsErrors } from "./elevenlabs-errors.ts";

// Each on one line: the worktree sandbox finds paid services and keys by reading these lines.
const KEY: KeySpec = { env: "ELEVENLABS_API_KEY", keychain: "elevenlabs-api-key" };
const ELEVENLABS: PaidService = { id: "elevenlabs", name: "ElevenLabs", key: KEY };
const BASE_URL = "https://api.elevenlabs.io";

/** How long one paid call may take: the audio is made while the request waits. */
const SPEAK_TIMEOUT = "3 minutes";
const COMPOSE_TIMEOUT = "6 minutes";
/** How long a free call, a search or adding a voice, may take. */
const FREE_CALL_TIMEOUT = "30 seconds";

/**
 * ElevenLabs' voice models, priced per character from elevenlabs.io/pricing/api (audio tags count
 * too). Only the v4 and v3 families speak Catalan and take tags like [whispers].
 */
export const ELEVENLABS_VOICE_MODELS = {
	eleven_v4: {
		provider: "elevenlabs",
		job: "voice",
		endpoint: "eleven_v4",
		billedBy: "character",
		usdPerUnit: 0.00008,
		priceChecked: "2026-12-05",
		voice: { maxChars: 5000 },
	},
	eleven_v4_turbo: {
		provider: "elevenlabs",
		job: "voice",
		endpoint: "eleven_v4_turbo",
		billedBy: "character",
		usdPerUnit: 0.00004,
		priceChecked: "2026-12-05",
		voice: { maxChars: 5000 },
	},
	eleven_v3: {
		provider: "elevenlabs",
		job: "voice",
		endpoint: "eleven_v3",
		billedBy: "character",
		usdPerUnit: 0.00008,
		priceChecked: "2026-12-05",
		voice: { maxChars: 5000 },
	},
} satisfies Record<string, Model>;

/**
 * ElevenLabs' music models, priced per minute of music. Each request names its model: the API's
 * own default is going away.
 */
export const ELEVENLABS_MUSIC_MODELS = {
	music_v2_5: {
		provider: "elevenlabs",
		job: "music",
		endpoint: "music_v2_5",
		billedBy: "minute",
		usdPerUnit: 0.15,
		priceChecked: "2026-12-05",
		music: { minSec: 3, maxSec: 300 },
	},
	music_v2: {
		provider: "elevenlabs",
		job: "music",
		endpoint: "music_v2",
		billedBy: "minute",
		usdPerUnit: 0.15,
		priceChecked: "2026-12-05",
		music: { minSec: 3, maxSec: 300 },
	},
} satisfies Record<string, Model>;

const SharedVoices = Schema.Struct({
	voices: Schema.Array(
		Schema.Struct({
			voice_id: Schema.String,
			public_owner_id: Schema.optionalKey(Schema.String),
			name: Schema.String,
			language: Schema.optionalKey(Schema.NullOr(Schema.String)),
			verified_languages: Schema.optionalKey(
				Schema.NullOr(Schema.Array(Schema.Struct({ language: Schema.String }))),
			),
			gender: Schema.optionalKey(Schema.NullOr(Schema.String)),
			accent: Schema.optionalKey(Schema.NullOr(Schema.String)),
			age: Schema.optionalKey(Schema.NullOr(Schema.String)),
			descriptive: Schema.optionalKey(Schema.NullOr(Schema.String)),
			use_case: Schema.optionalKey(Schema.NullOr(Schema.String)),
			preview_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
			is_added_by_user: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
		}),
	),
});
type SharedVoice = (typeof SharedVoices.Type)["voices"][number];

const Added = Schema.Struct({ voice_id: Schema.String });

/** Words that are there, without blanks or repeats. */
const present = (...values: ReadonlyArray<string | null | undefined>): ReadonlyArray<string> => [
	...new Set(
		values.flatMap((value) =>
			value === null || value === undefined || value === "" ? [] : [value],
		),
	),
];

const foundVoiceOf = (voice: SharedVoice): FoundVoice => ({
	voiceId: voice.voice_id,
	name: voice.name,
	languages: present(voice.language, ...(voice.verified_languages ?? []).map((v) => v.language)),
	tags: present(voice.gender, voice.accent, voice.age, voice.descriptive, voice.use_case),
	previewUrl: voice.preview_url ?? undefined,
	// A voice already in the account needs no adding.
	ownerId: voice.is_added_by_user === true ? undefined : voice.public_owner_id,
});

/** The parts both ElevenLabs layers share: its address, its key and its HTTP client. */
const elevenLabsApi = Effect.gen(function* () {
	const env = yield* ProviderEnv;
	const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
	const base = env.endpoints[ELEVENLABS.id] ?? BASE_URL;
	const signed = (key: Redacted.Redacted<string>) =>
		HttpClientRequest.setHeader("xi-api-key", Redacted.value(key));

	/**
	 * A paid call that answers with audio, needing `permission` on the key. Its outcome decides
	 * whether its cost stays counted; a reply that isn't audio is never returned as audio.
	 */
	const audioFrom = (path: string, body: object, timeout: Duration.Input, permission: string) =>
		Effect.gen(function* () {
			const key = yield* requireKey(env, KEY);
			const errors = elevenLabsErrors(permission);
			const reply = yield* HttpClientRequest.post(`${base}${path}`).pipe(
				signed(key),
				HttpClientRequest.setUrlParam("output_format", "mp3_44100_128"),
				HttpClientRequest.bodyJsonUnsafe(body),
				http.execute,
				Effect.flatMap(audioReplyOf),
				Effect.timeout(timeout),
				Effect.catch(failureOf(ELEVENLABS, "send", errors)),
			);
			return yield* audioOf(ELEVENLABS, errors)(reply);
		});

	return { env, http, base, signed, audioFrom };
});

export const elevenLabsVoiceLayer = Layer.effect(
	VoiceMaker,
	Effect.gen(function* () {
		const api = yield* elevenLabsApi;

		const search = Effect.fn("elevenlabs.search")(function* (query: VoiceQuery) {
			const key = yield* requireKey(api.env, KEY);
			const reply = yield* HttpClientRequest.get(`${api.base}/v1/shared-voices`).pipe(
				api.signed(key),
				HttpClientRequest.setUrlParams({
					page_size: String(query.limit),
					...(query.text === undefined ? {} : { search: query.text }),
					...(query.language === undefined ? {} : { language: query.language }),
				}),
				api.http.execute,
				Effect.flatMap(HttpClientResponse.schemaBodyJson(SharedVoices)),
				Effect.timeout(FREE_CALL_TIMEOUT),
				Effect.catch(failureOf(ELEVENLABS, "free", elevenLabsErrors("Voices (read)"))),
			);
			return reply.voices.slice(0, query.limit).map(foundVoiceOf);
		});

		const addToAccount = Effect.fn("elevenlabs.addToAccount")(function* (
			voice: FoundVoice,
			name: string,
		) {
			if (voice.ownerId === undefined) return voice.voiceId;
			const key = yield* requireKey(api.env, KEY);
			const added = yield* HttpClientRequest.post(
				`${api.base}/v1/voices/add/${voice.ownerId}/${voice.voiceId}`,
			).pipe(
				api.signed(key),
				HttpClientRequest.bodyJsonUnsafe({ new_name: name }),
				api.http.execute,
				Effect.flatMap(HttpClientResponse.schemaBodyJson(Added)),
				Effect.timeout(FREE_CALL_TIMEOUT),
				Effect.catch(failureOf(ELEVENLABS, "free", elevenLabsErrors("Voices (write)"))),
			);
			return added.voice_id;
		});

		const speak = (model: Model, job: SpeakJob) =>
			api.audioFrom(
				`/v1/text-to-speech/${encodeURIComponent(job.voiceId)}`,
				{
					// A model added in config.json can add fields, but not change what's said or how fast.
					...model.options,
					text: job.text,
					model_id: model.endpoint,
					voice_settings: { speed: job.speed },
				},
				SPEAK_TIMEOUT,
				"Text to Speech",
			);

		return VoiceMaker.of({
			provider: ELEVENLABS.id,
			keys: [KEY],
			checks: Effect.succeed(addressChecks(api.env, ELEVENLABS.id)),
			models: ELEVENLABS_VOICE_MODELS,
			defaultModel: "eleven_v4",
			search,
			addToAccount,
			speak,
		});
	}),
);

export const elevenLabsMusicLayer = Layer.effect(
	MusicMaker,
	Effect.gen(function* () {
		const api = yield* elevenLabsApi;

		const compose = (model: Model, job: ComposeJob) =>
			api.audioFrom(
				"/v1/music",
				{
					// A model added in config.json can add fields, but not change the prompt, nor the length
					// the reservation was made for.
					...model.options,
					prompt: job.prompt,
					music_length_ms: Math.round(job.seconds * 1000),
					model_id: model.endpoint,
					force_instrumental: true,
				},
				COMPOSE_TIMEOUT,
				"Music",
			);

		return MusicMaker.of({
			provider: ELEVENLABS.id,
			keys: [KEY],
			// The voice layer reports the address already.
			checks: Effect.succeed([]),
			models: ELEVENLABS_MUSIC_MODELS,
			defaultModel: "music_v2_5",
			compose,
		});
	}),
);
