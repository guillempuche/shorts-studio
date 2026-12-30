// What every transcription provider must do, as a test suite. A provider's test file runs it
// with a harness that builds the provider in each state; the in-memory fake runs it too, so the
// fake the use-case tests rely on can't drift from the real providers. Only tests import this.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Model } from "@shorts-studio/domain/models";
import { tempDir } from "@shorts-studio/manifest/test";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { Transcriber } from "../audio/ports.ts";
import { defaultModelOf } from "./models.ts";

export interface TranscriberHarness {
	/**
	 * The provider, with its service answering with words, refusing (an HTTP 4xx), not saying
	 * whether it took the file on (a 5xx, or a dropped connection), or out of reach (a local port
	 * that was just closed), and with or without its key.
	 */
	readonly make: (setup: {
		readonly answer: "words" | "refused" | "unknown" | "unreachable";
		readonly withKey: boolean;
	}) => Promise<Transcriber["Service"]>;
}

/** A small audio file to send: providers read and upload it, fakes ignore what's in it. */
const audioFile = (): string => {
	const file = join(tempDir(), "audio.m4a");
	writeFileSync(file, new Uint8Array(64));
	return file;
};

export const transcriberContract = (name: string, harness: TranscriberHarness): void => {
	describe(`${name}, as a transcription provider`, () => {
		it("should offer whole transcription models of its own, with its default among them", async () => {
			// GIVEN the provider
			const transcriber = await harness.make({ answer: "words", withKey: true });

			// THEN its default model is one of its own
			expect(Object.keys(transcriber.models)).toContain(transcriber.defaultModel);
			// AND each of its models is a whole transcription model of this provider, with a price
			for (const [modelName, model] of Object.entries(transcriber.models)) {
				expect(Schema.is(Model)(model), modelName).toBe(true);
				expect(model.provider, modelName).toBe(transcriber.provider);
				expect(model.job, modelName).toBe("transcribe");
				expect(model.usdPerUnit, modelName).toBeGreaterThan(0);
			}
		});

		it("should return the language, the text and each word in order with its timing", async () => {
			// GIVEN a provider whose service hears speech
			const transcriber = await harness.make({ answer: "words", withKey: true });

			// WHEN a file is transcribed
			const transcript = await Effect.runPromise(
				transcriber.transcribe(defaultModelOf(transcriber), audioFile(), undefined),
			);

			// THEN it names the language and gives the text and at least one word
			expect(transcript.language).not.toBe("");
			expect(transcript.text).not.toBe("");
			expect(transcript.words.length).toBeGreaterThan(0);
			// AND every word has text and a start no later than its end, in order
			transcript.words.forEach((word, index) => {
				expect(word.text).not.toBe("");
				expect(word.start).toBeLessThanOrEqual(word.end);
				const previous = transcript.words[index - 1];
				if (previous !== undefined) expect(word.start).toBeGreaterThanOrEqual(previous.start);
			});
		});

		it("should fail as a provider error with a fix when the service refuses", async () => {
			// GIVEN a provider whose service refuses the request
			const transcriber = await harness.make({ answer: "refused", withKey: true });

			// WHEN a file is transcribed
			const error = await Effect.runPromise(
				Effect.flip(transcriber.transcribe(defaultModelOf(transcriber), audioFile(), undefined)),
			);

			// THEN it is a refusal, which billed nothing, and says what to do
			expect(error.reason._tag).toBe("Refused");
			expect(error.code).toBe("provider");
			expect(error.fix).not.toBe("");
		});

		it("should leave a call with an unknown outcome as ProviderFailed, never Refused", async () => {
			// GIVEN a provider whose service may have taken the file on without saying so
			const transcriber = await harness.make({ answer: "unknown", withKey: true });

			// WHEN a file is transcribed
			const error = await Effect.runPromise(
				Effect.flip(transcriber.transcribe(defaultModelOf(transcriber), audioFile(), undefined)),
			);

			// THEN it fails with reason ProviderFailed, so its reservation stays counted
			expect(error.reason._tag).toBe("ProviderFailed");
			expect(error.code).toBe("provider");
		});

		it("should report a service that can't be reached as NotSent, which billed nothing", async () => {
			// GIVEN a provider whose service can't be reached from this machine
			const transcriber = await harness.make({ answer: "unreachable", withKey: true });

			// WHEN a file is transcribed
			const error = await Effect.runPromise(
				Effect.flip(transcriber.transcribe(defaultModelOf(transcriber), audioFile(), undefined)),
			);

			// THEN it fails with reason NotSent, a provider failure, so its reservation is freed
			expect(error.reason._tag).toBe("NotSent");
			expect(error.code).toBe("provider");
		});

		it("should say which key to set when its key is missing", async (test) => {
			// GIVEN the provider without its key
			const transcriber = await harness.make({ answer: "words", withKey: false });
			// A provider that needs no key can't miss one.
			if (transcriber.keys.length === 0) test.skip();

			// WHEN a file is transcribed
			const error = await Effect.runPromise(
				Effect.flip(transcriber.transcribe(defaultModelOf(transcriber), audioFile(), undefined)),
			);

			// THEN it fails with missing-key, naming the key
			expect(error.code).toBe("missing-key");
			expect(error.message).toContain(transcriber.keys[0]?.env);
		});
	});
};
