import { MusicMaker, VoiceMaker } from "@shorts-studio/usecases/ports";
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
		answer === "refused" ? { status: 422 } : answer === "unknown" ? { status: 502 } : {};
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
