import { schemaIssues } from "@shorts-studio/kernel";
import type { Word } from "@shorts-studio/manifest";
import { type CaptionEdits, WordEdit } from "@shorts-studio/manifest";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	CaptionText,
	captionOf,
	editedCaptions,
	editsFor,
	NO_EDITS,
	overLimits,
	staleEdits,
	withBreak,
	withJoin,
	withWordEdit,
} from "./caption-edits.ts";
import { groupCaptions } from "./captions.ts";

/** A steady speaker: short words of 0.3 s with 0.05 s between them, so captions hold four. */
const steadyWords = (count: number): Array<Word> =>
	Array.from({ length: count }, (_, i) => ({
		text: `w${i}`,
		start: i * 0.35,
		end: i * 0.35 + 0.3,
	}));

const indexesOf = (captions: ReturnType<typeof editedCaptions>) =>
	captions.map((caption) => caption.words.map((word) => word.index));

const word = (words: ReadonlyArray<Word>, index: number) => ({
	...(words[index] as Word),
	index,
});

describe("editedCaptions", () => {
	it("should group as before when there are no edits", () => {
		// GIVEN twenty steady words
		const words = steadyWords(20);

		// WHEN they're grouped with no edits
		const captions = editedCaptions(words, undefined);

		// THEN the captions are exactly those grouping always made
		expect(captions.map(({ start, end, text }) => ({ start, end, text }))).toEqual(
			groupCaptions(words).map(({ start, end, text }) => ({ start, end, text })),
		);
	});

	it("should change a word's text and keep its timing and its caption's words", () => {
		// GIVEN words whose word 5 is misspelt
		const words = steadyWords(12);
		const edits = withWordEdit(NO_EDITS("t1"), word(words, 5), { text: "Cristina" });

		// WHEN the captions are built with the fix
		const captions = editedCaptions(words, edits);

		// THEN word 5 reads "Cristina", at the same times
		const fixed = captions.flatMap((c) => c.words).find((w) => w.index === 5);
		expect(fixed).toEqual({ ...words[5], text: "Cristina", index: 5 });
		// AND every caption holds the same words as before
		expect(indexesOf(captions)).toEqual(indexesOf(editedCaptions(words, undefined)));
	});

	it("should never regroup the neighbours when a fix makes a caption too long", () => {
		// GIVEN a fix that makes word 1 forty characters long
		const words = steadyWords(12);
		const edits = withWordEdit(NO_EDITS("t1"), word(words, 1), { text: "x".repeat(40) });

		// WHEN the captions are built
		const captions = editedCaptions(words, edits);

		// THEN the captions hold the same words as before
		expect(indexesOf(captions)).toEqual(indexesOf(editedCaptions(words, undefined)));
		// AND the fixed caption is over the character limit, for draft check to report
		expect(overLimits(captionOf(captions, 1)?.words ?? [])).toEqual([
			{ what: "too many characters", amount: 7, unit: "characters" },
		]);
	});

	it("should leave out a dropped word, and drop a caption left with none", () => {
		// GIVEN the four words of the second caption dropped
		const words = steadyWords(12);
		const second = (editedCaptions(words, undefined)[1]?.words ?? []).map((w) => w.index);
		const edits = second.reduce(
			(all, index) => withWordEdit(all, word(words, index), { drop: true }),
			NO_EDITS("t1"),
		);

		// WHEN the captions are built
		const captions = editedCaptions(words, edits);

		// THEN no caption shows those words
		expect(captions.flatMap((c) => c.words.map((w) => w.index))).not.toContain(second[0]);
		// AND there's one caption fewer
		expect(captions).toHaveLength(editedCaptions(words, undefined).length - 1);
	});

	it("should ignore a word edit whose word no longer reads as it did", () => {
		// GIVEN a fix made when word 3 read "w3", and a transcript where it reads "other"
		const words = steadyWords(8);
		const edits = withWordEdit(NO_EDITS("t1"), word(words, 3), { text: "fixed" });
		const changed = words.map((w, i) => (i === 3 ? { ...w, text: "other" } : w));

		// WHEN the captions are built from the changed words
		const captions = editedCaptions(changed, edits);

		// THEN word 3 keeps the transcript's text
		expect(captions.flatMap((c) => c.words).find((w) => w.index === 3)?.text).toBe("other");
	});

	it("should split a full caption after the word named", () => {
		// GIVEN captions of four words each, [0 1 2 3][4 5 6 7]…
		const words = steadyWords(12);

		// WHEN a break goes after word 1
		const captions = editedCaptions(words, withBreak(NO_EDITS("t1"), 1, false));

		// THEN the first caption splits in two and the next is untouched
		expect(indexesOf(captions).slice(0, 3)).toEqual([
			[0, 1],
			[2, 3],
			[4, 5, 6, 7],
		]);
	});

	it("should join a caption with the next when the break after it is taken away", () => {
		// GIVEN captions [0 1 2 3][4 5 6 7]…, and the break after word 3 taken away
		const words = steadyWords(12);
		const edits = withBreak(NO_EDITS("t1"), 3, true);

		// WHEN the captions are built
		const captions = editedCaptions(words, edits);

		// THEN words 0–7 share one caption, over the words limit
		expect(indexesOf(captions)[0]).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		expect(overLimits(captions[0]?.words ?? [])[0]?.what).toBe("too many words");
	});

	it("should move a break as a join then a split", () => {
		// GIVEN [0 1 2 3][4 5 6 7]: join after 3, then split after 5
		const words = steadyWords(12);
		const edits = withBreak(withBreak(NO_EDITS("t1"), 3, true), 5, false);

		// WHEN the captions are built
		const captions = editedCaptions(words, edits);

		// THEN the break sits after word 5
		expect(indexesOf(captions).slice(0, 2)).toEqual([
			[0, 1, 2, 3, 4, 5],
			[6, 7],
		]);
	});

	it("should join a caption whose last word was dropped with the next", () => {
		// GIVEN [w0 w1 w2 um][w4 w5 w6 w7], with "um" (word 3) dropped
		const words = steadyWords(8).map((w, i) => (i === 3 ? { ...w, text: "um" } : w));
		const dropped = withWordEdit(NO_EDITS("t1"), word(words, 3), { drop: true });

		// WHEN the captions are joined after word 2, the last one shown
		const captions = editedCaptions(words, withJoin(dropped, 2, 4));

		// THEN words 0–7 share one caption, without the dropped word
		expect(indexesOf(captions)).toEqual([[0, 1, 2, 4, 5, 6, 7]]);
	});

	it("should ignore a taken-away break that grouping no longer makes", () => {
		// GIVEN a break taken away after word 2, where grouping makes none
		const words = steadyWords(12);

		// WHEN the captions are built
		const captions = editedCaptions(words, withBreak(NO_EDITS("t1"), 2, true));

		// THEN they're as grouping makes them
		expect(indexesOf(captions)).toEqual(indexesOf(editedCaptions(words, undefined)));
	});

	it("should time a caption from the words it still shows", () => {
		// GIVEN the first word of the second caption dropped
		const words = steadyWords(12);
		const edits = withWordEdit(NO_EDITS("t1"), word(words, 4), { drop: true });

		// WHEN the captions are built
		const second = editedCaptions(words, edits)[1];

		// THEN the caption starts with word 5
		expect(second?.start).toBe(words[5]?.start);
	});
});

describe("withWordEdit", () => {
	it("should remove a fix that puts the transcript's own text back", () => {
		// GIVEN a fix on word 2
		const words = steadyWords(4);
		const fixed = withWordEdit(NO_EDITS("t1"), word(words, 2), { text: "x" });

		// WHEN word 2 is set back to its own text
		const back = withWordEdit(fixed, word(words, 2), { text: "w2" });

		// THEN no edit is left
		expect(back.words).toEqual([]);
	});

	it("should undo a drop when the word gets new text", () => {
		// GIVEN word 2 dropped
		const words = steadyWords(4);
		const dropped = withWordEdit(NO_EDITS("t1"), word(words, 2), { drop: true });

		// WHEN it gets new text
		const fixed = withWordEdit(dropped, word(words, 2), { text: "two" });

		// THEN its one edit is the new text
		expect(fixed.words).toEqual([{ word: 2, from: "w2", text: "two" }]);
	});
});

describe("withBreak", () => {
	it("should cancel a taken-away break when a split puts it back", () => {
		// GIVEN the break after word 3 taken away
		const joined = withBreak(NO_EDITS("t1"), 3, true);

		// WHEN a break goes after word 3 again
		const split = withBreak(joined, 3, false);

		// THEN nothing is changed from grouping
		expect(split.breaks).toEqual({ added: [], removed: [] });
	});
});

describe("editsFor and staleEdits", () => {
	const edits: CaptionEdits = {
		transcriptHash: "old",
		words: [{ word: 1, from: "a", text: "b" }],
		breaks: { added: [4], removed: [] },
	};

	it("should apply edits only to the transcript they were made on", () => {
		// GIVEN edits made on transcript "old"
		// WHEN asked for a transcript that hashes to "old", then to "new"
		// THEN they apply only to the first
		expect(editsFor(edits, "old")).toBe(edits);
		expect(editsFor(edits, "new")).toBeUndefined();
	});

	it("should count the edits made on another transcript", () => {
		// GIVEN two edits made on transcript "old"
		// WHEN the transcript is now "new"
		// THEN both are stale, and none when it's still "old"
		expect(staleEdits(edits, "new")).toBe(2);
		expect(staleEdits(edits, "old")).toBe(0);
	});

	it("should treat an empty set as no edits", () => {
		// GIVEN a set with nothing in it
		// WHEN asked for its transcript
		// THEN there are no edits to apply
		expect(editsFor(NO_EDITS("old"), "old")).toBeUndefined();
	});
});

describe("CaptionText", () => {
	const decode = (text: string) => Schema.decodeUnknownResult(CaptionText, { errors: "all" })(text);

	it("should take a word as it may read, emoji and other scripts included", () => {
		// GIVEN words a caption can show
		// WHEN each is decoded
		// THEN each is taken as it is
		for (const text of ["Cristina", "New York", "🔥", "日本", "مرحبا"]) {
			expect(Result.isSuccess(decode(text))).toBe(true);
		}
	});

	it("should still load a stored fix longer than today's limit, refusing it only as new text", () => {
		// GIVEN a fix of 43 characters, as a post.json saved under a higher limit holds it
		const stored = { word: 1, from: "w1", text: "x".repeat(43) };

		// WHEN it's read as a stored edit, and checked as new text
		// THEN it loads, and as new text it's refused
		expect(Result.isSuccess(Schema.decodeUnknownResult(WordEdit)(stored))).toBe(true);
		expect(Result.isFailure(decode(stored.text))).toBe(true);
	});

	it("should name every rule a word breaks, so a hand-edited post.json can't hold it either", () => {
		// GIVEN 43 characters with a brace in them
		// WHEN it's decoded
		const result = decode(`{${"x".repeat(42)}`);

		// THEN both the character and the length are named
		const messages = Result.isFailure(result)
			? schemaIssues(result.failure).map(({ message }) => message)
			: [];
		expect(messages).toEqual([
			"The new text has a character captions can't show: a brace, a backslash, a line break, or a bidi or zero-width mark.",
			"The new text is longer than a whole caption (42 characters).",
		]);
	});

	it("should refuse blank text, line breaks, bidi overrides and zero-width marks", () => {
		// GIVEN each kind of text a caption can't show
		// WHEN each is decoded
		// THEN each is refused
		for (const text of ["", "  ", "a\nb", "a\u202Eb", "a\u200Bb", "a\\b"]) {
			expect(Result.isFailure(decode(text)), JSON.stringify(text)).toBe(true);
		}
	});
});
