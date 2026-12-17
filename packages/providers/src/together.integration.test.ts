// Together's provider against the fake that measures the audio: pnpm test:integration (needs ffmpeg).

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Transcriber } from "@shorts-studio/usecases/audio/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { providerContext, providerOf } from "./test/context.ts";
import { startFakeTogether } from "./test/together-server.ts";
import { TOGETHER_MODELS, togetherLayer } from "./together.ts";

/** Together's provider talking to a fake that answers with steady words over the audio. */
const fittingTogether = async () => {
	const fake = await startFakeTogether({ fitToAudio: true, uploads: tempDir() });
	onTestFinished(() => fake.close());
	return providerOf(
		Transcriber,
		togetherLayer,
		providerContext({ endpoints: { together: fake.url }, secrets: { TOGETHER_API_KEY: "fake" } }),
	);
};

const MODEL = TOGETHER_MODELS["openai/whisper-large-v3"];

describe("the Together fake that fits the audio", () => {
	it("should give words over the whole of a real audio file", async () => {
		// GIVEN six seconds of tone, as WAV
		const file = join(tempDir(), "tone.wav");
		execFileSync("ffmpeg", [
			"-hide_banner",
			"-loglevel",
			"error",
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=440:duration=6",
			file,
		]);
		const together = await fittingTogether();

		// WHEN it is transcribed through the provider
		const transcript = await Effect.runPromise(together.transcribe(MODEL, file, undefined));

		// THEN the words run from the start to near the end, all inside the audio
		expect(transcript.words[0]?.start).toBe(0);
		expect(transcript.words.at(-1)?.end ?? 0).toBeGreaterThan(5);
		expect(transcript.words.at(-1)?.end ?? 99).toBeLessThanOrEqual(6);
	});

	it("should refuse a file that isn't audio, so the provider reports a refusal", async () => {
		// GIVEN a text file named like audio
		const file = join(tempDir(), "notes.m4a");
		writeFileSync(file, "not audio");
		const together = await fittingTogether();

		// WHEN it is transcribed
		const error = await Effect.runPromise(Effect.flip(together.transcribe(MODEL, file, undefined)));

		// THEN the provider fails, as it does for Together's own refusals
		expect(error.code).toBe("provider");
	});
});
