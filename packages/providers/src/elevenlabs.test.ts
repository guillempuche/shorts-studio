import { MusicMaker, VoiceMaker } from "@shorts-studio/usecases/audio/ports";
import {
	musicMakerContract,
	voiceMakerContract,
} from "@shorts-studio/usecases/test/audio-maker.contract";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import {
	ELEVENLABS_MUSIC_MODELS,
	ELEVENLABS_VOICE_MODELS,
	elevenLabsMusicLayer,
	elevenLabsVoiceLayer,
} from "./elevenlabs.ts";
import { closedUrl, providerContext, providerOf } from "./test/context.ts";
import { type FakeElevenLabsOptions, startFakeElevenLabs } from "./test/elevenlabs-server.ts";

const KEY = { ELEVENLABS_API_KEY: "test-key" };

const contextAt = (url: string, withKey: boolean) =>
	providerContext({ endpoints: { elevenlabs: url }, secrets: withKey ? KEY : {} });

/** ElevenLabs' fake, answering as `answer` asks, and its address. */
const fakeFor = async (answer: "audio" | "refused" | "unknown" | "unreachable") => {
	if (answer === "unreachable") return { url: await closedUrl() };
	const options: FakeElevenLabsOptions =
		answer === "refused"
			? { failure: "insufficient_permissions" }
			: answer === "unknown"
				? { status: 502 }
				: {};
	const fake = await startFakeElevenLabs(options);
	onTestFinished(() => fake.close());
	return fake;
};

voiceMakerContract("ElevenLabs", {
	make: async ({ answer, withKey }) =>
		providerOf(VoiceMaker, elevenLabsVoiceLayer, contextAt((await fakeFor(answer)).url, withKey)),
});

musicMakerContract("ElevenLabs", {
	make: async ({ answer, withKey }) =>
		providerOf(MusicMaker, elevenLabsMusicLayer, contextAt((await fakeFor(answer)).url, withKey)),
});

describe("ElevenLabs", () => {
	it("should speak with the model and the speed asked for, with the key, and nothing the options could change", async () => {
		// GIVEN ElevenLabs, and a model added in config.json that asks for other words
		const fake = await startFakeElevenLabs();
		onTestFinished(() => fake.close());
		const voices = await providerOf(VoiceMaker, elevenLabsVoiceLayer, contextAt(fake.url, true));
		const greedy = {
			...ELEVENLABS_VOICE_MODELS.eleven_v4,
			options: { text: "something else", seed: 3 },
		};

		// WHEN a line is spoken with it, faster
		await Effect.runPromise(
			voices.speak(greedy, { voiceId: "v-deep", text: "Hello there.", speed: 1.1 }),
		);

		// THEN ElevenLabs got the line, the model and the speed on the voice's address, with the key
		expect(fake.requests[0]).toEqual({
			path: "/v1/text-to-speech/v-deep",
			key: "test-key",
			body: {
				seed: 3,
				text: "Hello there.",
				model_id: "eleven_v4",
				voice_settings: { speed: 1.1 },
			},
		});
	});

	it("should ask for music of the length reserved, without singing", async () => {
		// GIVEN ElevenLabs
		const fake = await startFakeElevenLabs();
		onTestFinished(() => fake.close());
		const music = await providerOf(MusicMaker, elevenLabsMusicLayer, contextAt(fake.url, true));

		// WHEN 30 s of music is asked for
		await Effect.runPromise(
			music.compose(ELEVENLABS_MUSIC_MODELS.music_v2_5, { prompt: "slow piano", seconds: 30 }),
		);

		// THEN the model, prompt and length were sent, as an instrumental
		expect(fake.requests[0]?.body).toEqual({
			prompt: "slow piano",
			music_length_ms: 30000,
			model_id: "music_v2_5",
			force_instrumental: true,
		});
	});

	it("should find shared voices by language, and add one to the account by its owner", async () => {
		// GIVEN ElevenLabs
		const fake = await startFakeElevenLabs();
		onTestFinished(() => fake.close());
		const voices = await providerOf(VoiceMaker, elevenLabsVoiceLayer, contextAt(fake.url, true));

		// WHEN Catalan voices are searched for, and the one found is added
		const [found] = await Effect.runPromise(
			voices.search({ text: undefined, language: "ca", limit: 5 }),
		);
		const id =
			found === undefined
				? ""
				: await Effect.runPromise(voices.addToAccount(found, "deep-narrator"));

		// THEN the voice that speaks it was found, with its owner, and the account's id comes back
		expect(found).toMatchObject({
			voiceId: "v-deep",
			ownerId: "owner-1",
			languages: ["en", "ca", "es"],
		});
		expect(id).toBe("v-deep-added");
	});
});

/** ElevenLabs' voices and music, against a fake answering with `options`. */
const elevenLabsWith = async (options: FakeElevenLabsOptions) => {
	const fake = await startFakeElevenLabs(options);
	onTestFinished(() => fake.close());
	const ctx = contextAt(fake.url, true);
	return {
		fake,
		voices: await providerOf(VoiceMaker, elevenLabsVoiceLayer, ctx),
		music: await providerOf(MusicMaker, elevenLabsMusicLayer, ctx),
	};
};

const speakWith = async (options: FakeElevenLabsOptions) => {
	const { voices } = await elevenLabsWith(options);
	return Effect.runPromise(
		Effect.flip(
			voices.speak(ELEVENLABS_VOICE_MODELS.eleven_v4, {
				voiceId: "v-deep",
				text: "Hello there.",
				speed: 1,
			}),
		),
	);
};

describe("ElevenLabs' failures", () => {
	it.each([
		["invalid_api_key", "It didn't accept ELEVENLABS_API_KEY"],
		["insufficient_permissions", "works, but it isn't allowed Text to Speech"],
		["missing_permissions", "works, but it isn't allowed Text to Speech"],
		["insufficient_credits", "add credits or change plan"],
		["voice_not_found", "voice search, then add it with voice add"],
		["rate_limit_exceeded", "wait a minute"],
		["concurrent_limit_exceeded", "providers.elevenlabs.parallel"],
		["system_busy", "try again in a few minutes"],
		["daily_generation_limit_reached", "try again in 24 hours"],
	])(
		"should refuse a voice-over answered %s with its own fix, nothing counted",
		async (code, fix) => {
			// GIVEN ElevenLabs answering every call with that code
			// WHEN a line is spoken
			const error = await speakWith({ failure: code });

			// THEN it's a refusal that billed nothing, with the fix for that code
			expect(error.reason._tag).toBe("Refused");
			expect(error.fix).toMatch(/^ElevenLabs refused the request, so nothing was counted\./);
			expect(error.fix).toContain(fix);
		},
	);

	it("should leave a step for the user when only they can change the key", async () => {
		// GIVEN ElevenLabs answering that the key isn't allowed this endpoint
		// WHEN a line is spoken
		const error = await speakWith({ failure: "insufficient_permissions" });

		// THEN the user is asked to allow it, and the message gives ElevenLabs' words and request id
		expect(error.nextSteps).toEqual([
			{ by: "user", note: "allow Text to Speech on ELEVENLABS_API_KEY" },
		]);
		expect(error.message).toContain("You do not have the required permissions for this action.");
		expect(error.message).toContain("(request fake-request-1)");
	});

	it("should give ElevenLabs' suggestion for a music prompt it refused", async () => {
		// GIVEN ElevenLabs refusing a music prompt, with a suggestion
		const { music } = await elevenLabsWith({ failure: "bad_prompt" });

		// WHEN music is composed
		const error = await Effect.runPromise(
			Effect.flip(
				music.compose(ELEVENLABS_MUSIC_MODELS.music_v2_5, { prompt: "like a hit", seconds: 10 }),
			),
		);

		// THEN nothing was counted, and the fix says how to rewrite it, with the suggestion
		expect(error.reason._tag).toBe("Refused");
		expect(error.fix).toContain("without artist, band or song names");
		expect(error.fix).toContain('"An upbeat indie pop track with bright guitars"');
	});

	it("should name each field a validation error lists", async () => {
		// GIVEN ElevenLabs answering 422 with a list of problems
		// WHEN a line is spoken
		const error = await speakWith({ failure: "validation" });

		// THEN the message names the field and what's wrong with it
		expect(error.message).toContain("text: Field required");
	});

	it.each([
		["json-200", "application/json"],
		["empty-200", "an empty body"],
	])(
		"should keep counted, and return nothing, for a reply that isn't audio: %s",
		async (failure, said) => {
			// GIVEN ElevenLabs answering a paid call with 200 but no audio
			// WHEN a line is spoken
			const error = await speakWith({ failure });

			// THEN it fails as an unknown outcome, saying what came back, so nothing is saved as audio
			expect(error.reason._tag).toBe("ProviderFailed");
			expect(error.message).toContain(said);
			expect(error.fix).toContain("its cost stays counted");
		},
	);

	it("should take audio sent with a type other than audio/*", async () => {
		// GIVEN ElevenLabs sending its MP3 as application/octet-stream
		const { voices } = await elevenLabsWith({ contentType: "application/octet-stream" });

		// WHEN a line is spoken
		const bytes = await Effect.runPromise(
			voices.speak(ELEVENLABS_VOICE_MODELS.eleven_v4, {
				voiceId: "v-deep",
				text: "Hello there.",
				speed: 1,
			}),
		);

		// THEN the audio comes back
		expect(bytes.length).toBeGreaterThan(0);
	});

	it("should explain a free search's refusal without speaking of cost", async () => {
		// GIVEN a key scoped without voices
		const { voices } = await elevenLabsWith({ failure: "insufficient_permissions" });

		// WHEN voices are searched for
		const error = await Effect.runPromise(
			Effect.flip(voices.search({ text: undefined, language: "ca", limit: 5 })),
		);

		// THEN the fix names the permission, and says nothing about counting
		expect(error.fix).toMatch(/^ElevenLabs refused it\./);
		expect(error.fix).toContain("Voices (read)");
		expect(error.fix).not.toMatch(/counted/);
	});

	it("should list a shared voice whose optional fields are null", async () => {
		// GIVEN the library answering a voice with null languages and a null added flag
		const { voices } = await elevenLabsWith({
			voices: [
				{
					voice_id: "v-null",
					public_owner_id: "owner-2",
					name: "Plain",
					language: "ca",
					verified_languages: null,
					gender: null,
					accent: null,
					age: null,
					descriptive: null,
					use_case: null,
					preview_url: null,
					is_added_by_user: null,
				},
			],
		});

		// WHEN voices are searched for
		const [found] = await Effect.runPromise(
			voices.search({ text: undefined, language: undefined, limit: 5 }),
		);

		// THEN it's listed with the language it has, and its owner to add it from
		expect(found).toMatchObject({
			voiceId: "v-null",
			languages: ["ca"],
			tags: [],
			ownerId: "owner-2",
		});
	});

	it("should say a shared voice's gender first among its tags", async () => {
		// GIVEN the library answering a woman's voice
		const { voices } = await elevenLabsWith({
			voices: [
				{ voice_id: "v-warm", name: "Warm", gender: "female", accent: "valencian", age: "old" },
			],
		});

		// WHEN voices are searched for
		const [found] = await Effect.runPromise(
			voices.search({ text: "warm", language: undefined, limit: 5 }),
		);

		// THEN an agent can tell it's a woman's
		expect(found?.tags).toEqual(["female", "valencian", "old"]);
	});
});
