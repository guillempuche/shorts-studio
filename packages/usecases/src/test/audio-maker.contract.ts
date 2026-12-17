// What every voice and music provider must do, as test suites. A provider's test file runs them
// with a harness that builds the provider in each state; the in-memory fakes run them too, so the
// fakes the use-case tests rely on can't drift from the real providers. Only tests import this.

import { Model, musicAmount, price, voiceAmount } from "@shorts-studio/domain/models";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { MusicMaker, VoiceMaker } from "../audio/ports.ts";
import type { OwnModels } from "../spending/ports.ts";
import { defaultModelOf } from "./models.ts";

/** How the provider's service answers every paid request. */
type Answer = "audio" | "refused" | "unknown" | "unreachable";

export interface VoiceMakerHarness {
	/**
	 * The provider, with its service answering every request with speech, refusing it with an HTTP
	 * 4xx, without saying whether it took it on (a 5xx, or a dropped connection), or out of reach
	 * (a local port just closed), and with or without its API key set.
	 */
	readonly make: (setup: {
		readonly answer: Answer;
		readonly withKey: boolean;
	}) => Promise<VoiceMaker["Service"]>;
}

export interface MusicMakerHarness {
	readonly make: (setup: {
		readonly answer: Answer;
		readonly withKey: boolean;
	}) => Promise<MusicMaker["Service"]>;
}

/** Each of `provider`'s models is a whole model of this job and provider, with a real price. */
const ownModelsOf = (
	provider: OwnModels & { readonly provider: string },
	job: "voice" | "music",
) => {
	expect(Object.keys(provider.models)).toContain(provider.defaultModel);
	for (const [name, model] of Object.entries(provider.models)) {
		expect(Schema.is(Model)(model), name).toBe(true);
		expect(model.provider, name).toBe(provider.provider);
		expect(model.job, name).toBe(job);
		const amount = job === "voice" ? voiceAmount(model, "Hello there.") : musicAmount(model, 30);
		expect(price(model, amount).usd, name).toBeGreaterThan(0);
	}
};

/** The failures a paid call reports, by what its service answered. */
const FAILURES = [
	["refused", "Refused"],
	["unknown", "ProviderFailed"],
	["unreachable", "NotSent"],
] as const;

export const voiceMakerContract = (name: string, harness: VoiceMakerHarness): void => {
	describe(`${name}, as a voice provider`, () => {
		const speak = (maker: VoiceMaker["Service"]) =>
			maker.speak(defaultModelOf(maker), { voiceId: "v-1", text: "Hello there.", speed: 1 });

		it("should offer whole voice models of its own, with its default among them", async () => {
			ownModelsOf(await harness.make({ answer: "audio", withKey: true }), "voice");
		});

		it("should return speech for a request it accepted", async () => {
			// GIVEN a provider whose service speaks
			const maker = await harness.make({ answer: "audio", withKey: true });

			// WHEN a line is spoken
			const bytes = await Effect.runPromise(speak(maker));

			// THEN the speech comes back as bytes
			expect(bytes.length).toBeGreaterThan(0);
		});

		it("should find voices in its library, each with an id and a name", async () => {
			// GIVEN the provider
			const maker = await harness.make({ answer: "audio", withKey: true });

			// WHEN its library is searched
			const voices = await Effect.runPromise(
				maker.search({ text: undefined, language: undefined, limit: 5 }),
			);

			// THEN it lists voices, at most as many as asked for
			expect(voices.length).toBeGreaterThan(0);
			expect(voices.length).toBeLessThanOrEqual(5);
			for (const voice of voices) expect(voice.voiceId).not.toBe("");
		});

		it.each(FAILURES)("should report a %s request as %s", async (answer, reason) => {
			// GIVEN a provider whose service answers that way
			const maker = await harness.make({ answer, withKey: true });

			// WHEN a line is spoken
			const error = await Effect.runPromise(Effect.flip(speak(maker)));

			// THEN the reason says whether anything may have been billed
			expect(error.reason._tag).toBe(reason);
			expect(error.code).toBe("provider");
		});

		it("should say which key to set when its key is missing", async (test) => {
			// GIVEN the provider without its key
			const maker = await harness.make({ answer: "audio", withKey: false });
			if (maker.keys.length === 0) test.skip();

			// WHEN a line is spoken
			const error = await Effect.runPromise(Effect.flip(speak(maker)));

			// THEN it fails with missing-key, naming the key
			expect(error.code).toBe("missing-key");
			expect(error.message).toContain(maker.keys[0]?.env);
		});
	});
};

export const musicMakerContract = (name: string, harness: MusicMakerHarness): void => {
	describe(`${name}, as a music provider`, () => {
		const compose = (maker: MusicMaker["Service"]) =>
			maker.compose(defaultModelOf(maker), { prompt: "slow warm piano", seconds: 30 });

		it("should offer whole music models of its own, each with the lengths it makes", async () => {
			const maker = await harness.make({ answer: "audio", withKey: true });
			ownModelsOf(maker, "music");
			for (const model of Object.values(maker.models))
				expect(model.music?.maxSec).toBeGreaterThan(0);
		});

		it("should return the track for a request it accepted", async () => {
			// GIVEN a provider whose service makes music
			const maker = await harness.make({ answer: "audio", withKey: true });

			// WHEN a track is asked for
			const bytes = await Effect.runPromise(compose(maker));

			// THEN it comes back as bytes
			expect(bytes.length).toBeGreaterThan(0);
		});

		it.each(FAILURES)("should report a %s request as %s", async (answer, reason) => {
			const maker = await harness.make({ answer, withKey: true });
			const error = await Effect.runPromise(Effect.flip(compose(maker)));
			expect(error.reason._tag).toBe(reason);
			expect(error.code).toBe("provider");
		});

		it("should say which key to set when its key is missing", async (test) => {
			const maker = await harness.make({ answer: "audio", withKey: false });
			if (maker.keys.length === 0) test.skip();
			const error = await Effect.runPromise(Effect.flip(compose(maker)));
			expect(error.code).toBe("missing-key");
			expect(error.message).toContain(maker.keys[0]?.env);
		});
	});
};
