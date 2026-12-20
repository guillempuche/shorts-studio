// Voice, music and beat finding in memory, for use case tests. Their audio is text that says
// what was asked for, so a test can read back what a voice-over or track holds.

import type { Model } from "@shorts-studio/domain/models";
import { Effect } from "effect";
import type { ComposeJob, FoundVoice, MusicMaker, SpeakJob, VoiceMaker } from "../audio/ports.ts";
import type { RhythmFinder } from "../rhythm-finder.ts";
import type { KeySpec } from "../run-context.ts";
import { paidCallFailure } from "./fakes.ts";

/** How a fake paid call answers: with audio, or refused, dropped or never sent. */
type Answer = "audio" | "refused" | "dropped" | "unreachable";

const answerWith = <A>(answer: Answer, audio: () => A) =>
	answer === "audio" ? Effect.sync(audio) : Effect.fail(paidCallFailure(answer));

export const FAKE_VOICE_MODELS = {
	"fake-voice": {
		provider: "fake-voices",
		job: "voice",
		endpoint: "fake/voice",
		billedBy: "character",
		usdPerUnit: 0.0001,
		priceChecked: "2026-11-01",
		voice: { maxChars: 200 },
	},
	"fake-bytes": {
		provider: "fake-voices",
		job: "voice",
		endpoint: "fake/bytes",
		billedBy: "byte",
		usdPerUnit: 0.00001,
		priceChecked: "2026-11-01",
		voice: { maxChars: 200 },
	},
} satisfies Record<string, Model>;

/** Two voices of the fake library: one in its account already, one shared by its owner. */
export const FAKE_VOICES: ReadonlyArray<FoundVoice> = [
	{
		voiceId: "v-deep",
		name: "Deep narrator",
		languages: ["en", "ca", "es"],
		tags: ["warm", "serious"],
		previewUrl: "https://voices.example/deep.mp3",
		ownerId: undefined,
	},
	{
		voiceId: "v-bright",
		name: "Bright young",
		languages: ["en"],
		tags: ["playful"],
		previewUrl: "https://voices.example/bright.mp3",
		ownerId: "owner-1",
	},
];

export type FakeVoiceMaker = VoiceMaker["Service"] & {
	/** Every paid request, in the order it was sent. */
	readonly spoken: Array<{ readonly endpoint: string } & SpeakJob>;
	/** Voices added to the account, by id. */
	readonly added: Array<string>;
	/** How the next requests answer. */
	answer: Answer;
	/** Request numbers, from 1, that fail as `dropped` (an unknown outcome). */
	readonly drop: Set<number>;
};

/** A voice provider in memory. Each speech is the line `voice <id> x<speed>: <text>`. */
export const fakeVoiceMaker = (
	options: { readonly keys?: ReadonlyArray<KeySpec> } = {},
): FakeVoiceMaker => {
	const maker: FakeVoiceMaker = {
		provider: "fake-voices",
		keys: options.keys ?? [],
		checks: Effect.succeed([]),
		models: FAKE_VOICE_MODELS,
		defaultModel: "fake-voice",
		spoken: [],
		added: [],
		answer: "audio",
		drop: new Set(),
		search: (query) =>
			Effect.succeed(
				FAKE_VOICES.filter(
					(voice) =>
						(query.language === undefined || voice.languages.includes(query.language)) &&
						(query.text === undefined ||
							`${voice.name} ${voice.tags.join(" ")}`
								.toLowerCase()
								.includes(query.text.toLowerCase())),
				).slice(0, query.limit),
			),
		addToAccount: (voice) =>
			Effect.sync(() => {
				maker.added.push(voice.voiceId);
				return voice.voiceId;
			}),
		speak: (model, job) =>
			Effect.suspend(() => {
				maker.spoken.push({ endpoint: model.endpoint, ...job });
				const answer = maker.drop.has(maker.spoken.length) ? "dropped" : maker.answer;
				return answerWith(answer, () =>
					new TextEncoder().encode(`voice ${job.voiceId} x${job.speed}: ${job.text}`),
				);
			}),
	};
	return maker;
};

export const FAKE_MUSIC_MODELS = {
	"fake-music": {
		provider: "fake-music",
		job: "music",
		endpoint: "fake/music",
		billedBy: "minute",
		usdPerUnit: 0.2,
		priceChecked: "2026-11-01",
		music: { minSec: 3, maxSec: 300 },
	},
} satisfies Record<string, Model>;

export type FakeMusicMaker = MusicMaker["Service"] & {
	readonly composed: Array<{ readonly endpoint: string } & ComposeJob>;
	answer: Answer;
};

/** A music provider in memory. Each track is the line `music <seconds>s: <prompt>`. */
export const fakeMusicMaker = (
	options: { readonly keys?: ReadonlyArray<KeySpec> } = {},
): FakeMusicMaker => {
	const maker: FakeMusicMaker = {
		provider: "fake-music",
		keys: options.keys ?? [],
		checks: Effect.succeed([]),
		models: FAKE_MUSIC_MODELS,
		defaultModel: "fake-music",
		composed: [],
		answer: "audio",
		compose: (model, job) =>
			Effect.suspend(() => {
				maker.composed.push({ endpoint: model.endpoint, ...job });
				return answerWith(maker.answer, () =>
					new TextEncoder().encode(`music ${job.seconds}s: ${job.prompt}`),
				);
			}),
	};
	return maker;
};

/** A beat finder that hears `times` in every file, or none installed when undefined. */
export const fakeRhythmFinder = (
	times: ReadonlyArray<number> | undefined = undefined,
): RhythmFinder["Service"] => ({
	provider: "fake-rhythm",
	keys: [],
	checks: Effect.succeed([]),
	beats: () => Effect.succeed(times),
});
