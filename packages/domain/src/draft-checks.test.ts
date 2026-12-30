import type { Word } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import { editedCaptions, NO_EDITS, withBreak, withWordEdit } from "./caption-edits.ts";
import {
	assEmojiProblems,
	type CheckedBeat,
	cutProblems,
	emptyBeatProblems,
} from "./draft-checks.ts";
import { captionLimitProblems } from "./story/caption-checks.ts";

const steadyWords = (count: number, from = 0): Array<Word> =>
	Array.from({ length: count }, (_, i) => ({
		text: `w${i}`,
		start: from + i * 0.35,
		end: from + i * 0.35 + 0.3,
	}));

describe("captionLimitProblems", () => {
	it("should name a caption by its words and start when a break and a fix take it over 42", () => {
		// GIVEN a break taken away after word 3, then a fix that lengthens word 5
		const words = steadyWords(40, 10.9);
		const joined = withBreak(NO_EDITS("t"), 3, true);
		const edits = withWordEdit(
			joined,
			{ ...(words[5] as Word), index: 5 },
			{
				text: "x".repeat(30),
			},
		);

		// WHEN the captions are checked
		const problems = captionLimitProblems(editedCaptions(words, edits));

		// THEN the joined caption is over both limits, named by its words and start time
		expect(problems).toEqual([
			{ where: "words 0–7 (0:10.9)", what: "too many words", amount: 4, unit: "words" },
			{ where: "words 0–7 (0:10.9)", what: "too many characters", amount: 9, unit: "characters" },
		]);
	});

	it("should find nothing in captions as grouping makes them", () => {
		// GIVEN steady words with no edits
		// WHEN they're checked
		// THEN nothing is over its limits
		expect(captionLimitProblems(editedCaptions(steadyWords(40), undefined))).toEqual([]);
	});
});

describe("emptyBeatProblems", () => {
	it("should name each beat with neither an image nor a clip", () => {
		// GIVEN three beats, the second with nothing to show
		const beats: Array<CheckedBeat> = [
			{ index: 0, start: 0, end: 2, picture: "image" },
			{ index: 1, start: 2, end: 4, picture: "none" },
			{ index: 2, start: 4, end: 6, picture: "clip" },
		];

		// WHEN they're checked
		// THEN beat 1 is named
		expect(emptyBeatProblems(beats)).toEqual([
			{ where: "beat 1 (0:02.0)", what: "no image or clip" },
		]);
	});
});

describe("cutProblems", () => {
	const beatsCutAt = (cut: number): Array<CheckedBeat> => [
		{ index: 0, start: 0, end: cut, picture: "image" },
		{ index: 1, start: cut, end: 20, picture: "image" },
	];

	it("should report a cut just after a caption appears, by how close it is", () => {
		// GIVEN the first caption shows from 0 s, and a cut at 0.2 s
		const captions = editedCaptions(steadyWords(4), undefined);

		// WHEN they're checked
		const problems = cutProblems(captions, beatsCutAt(0.2));

		// THEN the cut is reported 0.2 s after the caption appears
		expect(problems).toEqual([
			{
				where: "words 0–3 (0:00.0)",
				what: "a cut at 0:00.2 comes just after it appears",
				amount: 0.2,
				unit: "s",
			},
		]);
	});

	it("should leave a cut alone at the margin or in the middle", () => {
		// GIVEN the first caption, from 0 to 1.35 s
		const captions = editedCaptions(steadyWords(4), undefined);

		// WHEN cuts fall at exactly 0.3 s and at 0.7 s
		// THEN neither is reported
		expect(cutProblems(captions, beatsCutAt(0.3))).toEqual([]);
		expect(cutProblems(captions, beatsCutAt(0.7))).toEqual([]);
	});
});

describe("assEmojiProblems", () => {
	it("should report emoji in the hook and captions, but not © or ™", () => {
		// GIVEN a hook with 🔥, a caption with ❤️ and one with © and ™
		const words: Array<Word> = [
			{ text: "love", start: 0, end: 0.3 },
			{ text: "❤️.", start: 0.35, end: 0.6 },
			{ text: "brand©", start: 2, end: 2.3 },
			{ text: "name™", start: 2.35, end: 2.6 },
		];
		const captions = editedCaptions(words, undefined);

		// WHEN they're checked for ASS
		const problems = assEmojiProblems(captions, "This is 🔥 news");

		// THEN the hook and the first caption are reported, and nothing else
		expect(problems.map(({ where, amount }) => ({ where, amount }))).toEqual([
			{ where: "the hook", amount: 1 },
			{ where: "words 0–1 (0:00.0)", amount: 1 },
		]);
	});
});
