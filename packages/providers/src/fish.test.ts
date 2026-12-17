import { VoiceMaker } from "@shorts-studio/usecases/audio/ports";
import { voiceMakerContract } from "@shorts-studio/usecases/test/audio-maker.contract";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { FISH_MODELS, fishLayer } from "./fish.ts";
import { closedUrl, providerContext, providerOf } from "./test/context.ts";
import { startFakeFish } from "./test/fish-audio-server.ts";

const contextAt = (url: string, withKey: boolean) =>
	providerContext({
		endpoints: { "fish-audio": url },
		secrets: withKey ? { FISH_API_KEY: "test-key" } : {},
	});

voiceMakerContract("Fish Audio", {
	make: async ({ answer, withKey }) => {
		if (answer === "unreachable")
			return providerOf(VoiceMaker, fishLayer, contextAt(await closedUrl(), withKey));
		const fake = await startFakeFish(
			answer === "refused" ? { status: 422 } : answer === "unknown" ? { status: 502 } : {},
		);
		onTestFinished(() => fake.close());
		return providerOf(VoiceMaker, fishLayer, contextAt(fake.url, withKey));
	},
});

describe("Fish Audio", () => {
	it("should send the model in its header and the voice as its reference, priced by UTF-8 byte", async () => {
		// GIVEN Fish Audio
		const fake = await startFakeFish();
		onTestFinished(() => fake.close());
		const voices = await providerOf(VoiceMaker, fishLayer, contextAt(fake.url, true));

		// WHEN a line is spoken, slower
		await Effect.runPromise(
			voices.speak(FISH_MODELS["s3-pro"], { voiceId: "fish-warm", text: "Hola.", speed: 0.9 }),
		);

		// THEN the model went in its header, the voice and speed in the body, with the key
		expect(fake.requests[0]).toEqual({
			model: "s3-pro",
			authorization: "Bearer test-key",
			body: { text: "Hola.", reference_id: "fish-warm", format: "mp3", prosody: { speed: 0.9 } },
		});
		// AND it's billed by the byte
		expect(FISH_MODELS["s3-pro"].billedBy).toBe("byte");
	});

	it("should find voices by language, each with its sample", async () => {
		const fake = await startFakeFish();
		onTestFinished(() => fake.close());
		const voices = await providerOf(VoiceMaker, fishLayer, contextAt(fake.url, true));
		const found = await Effect.runPromise(
			voices.search({ text: undefined, language: "es", limit: 5 }),
		);
		expect(found).toEqual([
			expect.objectContaining({
				voiceId: "fish-warm",
				previewUrl: "https://voices.example/warm.mp3",
			}),
		]);
	});

	it("should keep counted, and return nothing, when speech comes back empty", async () => {
		// GIVEN Fish Audio answering a paid call with 200 and no bytes
		const fake = await startFakeFish({ audio: () => new Uint8Array() });
		onTestFinished(() => fake.close());
		const voices = await providerOf(VoiceMaker, fishLayer, contextAt(fake.url, true));

		// WHEN a line is spoken
		const error = await Effect.runPromise(
			Effect.flip(
				voices.speak(FISH_MODELS["s3-pro"], { voiceId: "fish-warm", text: "Hola.", speed: 1 }),
			),
		);

		// THEN it fails as an unknown outcome, so no empty file is saved as audio
		expect(error.reason._tag).toBe("ProviderFailed");
		expect(error.message).toContain("an empty body");
	});
});
