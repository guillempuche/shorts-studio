import { describe, expect, it } from "vitest";
import { steadyTranscript } from "./together-server.ts";

describe("steadyTranscript", () => {
	it("should fill the audio with words that never run past its end", () => {
		// GIVEN 8 seconds of audio
		// WHEN placeholder words are made for it
		const { words } = steadyTranscript(8);

		// THEN they start at 0, keep their order, and the last ends inside the audio
		expect(words[0]).toEqual({ word: "one", start: 0, end: 0.3 });
		expect(words.every((w, i) => i === 0 || w.start > (words[i - 1]?.start ?? 0))).toBe(true);
		expect(words.at(-1)?.end ?? 99).toBeLessThanOrEqual(8);
		expect(words.length).toBeGreaterThan(15);
	});

	it("should end every eighth word a sentence and pause after it", () => {
		// GIVEN 10 seconds of audio
		const { words } = steadyTranscript(10);

		// WHEN the eighth and ninth words are read
		const eighth = words[7];
		const ninth = words[8];

		// THEN the eighth ends with a full stop, and a 0.6 s pause comes before the ninth
		expect(eighth?.word).toBe("eight.");
		expect(Number(((ninth?.start ?? 0) - (eighth?.end ?? 0)).toFixed(3))).toBe(0.6);
	});

	it("should give no words for audio shorter than one word", () => {
		// GIVEN 0.2 seconds of audio
		// THEN there are no words, as for silence, and Together's provider reports that
		expect(steadyTranscript(0.2).words).toEqual([]);
	});
});
