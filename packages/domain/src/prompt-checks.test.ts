import { describe, expect, it } from "vitest";
import { promptWarnings } from "./prompt-checks.ts";

describe("promptWarnings", () => {
	it("should say nothing about a described scene", () => {
		// GIVEN a prompt that describes one scene concretely
		const prompt = "an old fisherman mends a net on the pier, low morning sun, 35mm film";

		// WHEN it's checked against a model that reads 80 words best
		const warnings = promptWarnings(prompt, { maxWords: 80 });

		// THEN there's nothing to change
		expect(warnings).toEqual([]);
	});

	it("should name each quality tag once, whatever its case", () => {
		// GIVEN a prompt with two quality tags, one twice
		const prompt = "Masterpiece, a fox in snow, 8K, masterpiece";

		// WHEN it's checked
		const warnings = promptWarnings(prompt);

		// THEN one warning names both, as first written, once each
		expect(warnings).toEqual([
			'"Masterpiece", "8K" add nothing: name the light, lens or film instead.',
		]);
	});

	it("should not take a tag inside another word for one", () => {
		// GIVEN words that contain a tag's letters
		const prompt = "a 48k-gold ring on a 4kg weight";

		// WHEN it's checked
		// THEN nothing is named
		expect(promptWarnings(prompt)).toEqual([]);
	});

	it("should name each negative phrase, suggesting what to write instead", () => {
		// GIVEN a style that forbids people and text
		const style = "warm light, no people, without text";

		// WHEN it's checked
		const [warning] = promptWarnings(style);

		// THEN both phrases are named, with a positive example
		expect(warning).toContain('"no people", "without text"');
		expect(warning).toContain("an empty street");
	});

	it("should leave negative phrases alone for a model that keeps out what they name", () => {
		// GIVEN a style that forbids text, and a model such as Nano Banana that reads exclusions
		const style = "warm light, no text, no logos";

		// WHEN it's checked for that model, and for one that draws what "no" names
		// THEN only the second warns
		expect(promptWarnings(style, { drawsNegatives: false })).toEqual([]);
		expect(promptWarnings(style, { drawsNegatives: true })).toHaveLength(1);
	});

	it("should leave alone words that only start like no", () => {
		// GIVEN words such as "noon" and "notebook"
		// WHEN it's checked
		// THEN nothing is named
		expect(promptWarnings("a notebook at noon, nobody around")).toEqual([]);
	});

	it("should warn about a prompt longer than the model's advised length, and only then", () => {
		// GIVEN a prompt of 81 words
		const prompt = Array.from({ length: 81 }, () => "word").join(" ");

		// WHEN it's checked with an advised 80, with 100, and with none
		// THEN only the first warns, saying the counts
		expect(promptWarnings(prompt, { maxWords: 80 })).toEqual([
			"81 words, over the 80 its model reads best: keep the subject, the light and the framing.",
		]);
		expect(promptWarnings(prompt, { maxWords: 100 })).toEqual([]);
		expect(promptWarnings(prompt)).toEqual([]);
	});
});
