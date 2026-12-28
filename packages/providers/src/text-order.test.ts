import { describe, expect, it } from "vitest";
import { orderedLines } from "./text-order.ts";

/** Each line's pieces from left to right, `·` for a gap, without the marks around them. */
const drawn = (text: string, lineLengths?: ReadonlyArray<number>): ReadonlyArray<string> => {
	const words = text.split(" ");
	return orderedLines(words, lineLengths ?? [words.length]).map((line) =>
		line
			.map((piece) => (piece === "gap" ? "·" : piece.text.replaceAll("\u200F", "")))
			// One piece per item, so the expected order reads the same in any editor.
			.join("|"),
	);
};

/** The same as `drawn`, from the pieces expected from left to right. */
const pieces = (...parts: ReadonlyArray<string>): string => parts.join("|");

describe("orderedLines", () => {
	it("should keep an English name in order inside Arabic", () => {
		// GIVEN an Arabic sentence with "New York" in it
		// WHEN it's ordered
		// THEN the Arabic runs from the right, and the name still reads "New York"
		expect(drawn("أحب New York كثيرا")).toEqual([
			pieces("كثيرا", "·", "New", "·", "York", "·", "أحب"),
		]);
	});

	it("should run an Arabic phrase from the right inside English, its comma and brackets outside", () => {
		// GIVEN English sentences with an Arabic phrase before a comma, and in brackets
		// WHEN each is ordered
		// THEN the phrase's first word is on its right, and the punctuation around the phrase
		expect(drawn("Say مرحبا بالعالم, ok?")).toEqual([
			pieces("Say", "·", "بالعالم", "·", "مرحبا", ",", "·", "ok?"),
		]);
		expect(drawn("He (مرحبا بالعالم) twice")).toEqual([
			pieces("He", "·", "(", "بالعالم", "·", "مرحبا", ")", "·", "twice"),
		]);
	});

	it("should put a right-to-left sentence's last mark on its left", () => {
		// GIVEN a Hebrew question, and an Arabic sentence that ends in an English name
		// WHEN each is ordered
		// THEN the mark is at the left end: with the last word, or before the name
		expect(drawn("למה לא?")).toEqual([pieces("לא?", "·", "למה")]);
		expect(drawn("إلى Los Angeles!")).toEqual([pieces("!", "Los", "·", "Angeles", "·", "إلى")]);
	});

	it("should mark right-to-left pieces only, so Takumi places their punctuation", () => {
		// GIVEN a Hebrew word with a question mark after an English one
		// WHEN it's ordered
		const [line] = orderedLines(["שלום", "OpenAI", "ישן?"], [3]);

		// THEN the Hebrew pieces carry the mark on both sides, and the English one none
		expect(line).toEqual([
			{ word: 2, text: "\u200Fישן?\u200F" },
			"gap",
			{ word: 1, text: "OpenAI" },
			"gap",
			{ word: 0, text: "\u200Fשלום\u200F" },
		]);
	});

	it("should order each line on its own, by the whole text's direction", () => {
		// GIVEN an Arabic sentence whose English title breaks over two lines
		// WHEN it's ordered in lines of 4 and 2 words
		// THEN each line runs from the right, the title's words in order on both
		expect(drawn("شاهد The Lord of Rings اليوم", [4, 2])).toEqual([
			pieces("The", "·", "Lord", "·", "of", "·", "شاهد"),
			pieces("اليوم", "·", "Rings"),
		]);
	});

	it("should keep a phrase whole around an emoji", () => {
		// GIVEN an emoji between two Arabic words in English, which bidi-js alone takes for a letter
		// WHEN it's ordered
		// THEN the phrase still runs from the right, the emoji in its middle
		expect(drawn("I love كتاب 🔥 جميل")).toEqual([
			pieces("I", "·", "love", "·", "جميل", "·", "🔥", "·", "كتاب"),
		]);
	});

	it("should take a flag for left-to-right letters, as Unicode does", () => {
		// GIVEN a flag between two Arabic words in English
		// WHEN it's ordered
		// THEN it breaks the phrase in two, each part in the sentence's own order
		expect(drawn("I love كتاب 🇪🇸 جميل")).toEqual([
			pieces("I", "·", "love", "·", "كتاب", "·", "🇪🇸", "·", "جميل"),
		]);
	});

	it("should keep a number whole around a no-break space", () => {
		// GIVEN "10 000" in Hebrew, its space a no-break one
		// WHEN it's ordered
		// THEN the thousands stay on the right
		expect(drawn("רק 10\u00A0000 צעדים")).toEqual([pieces("צעדים", "·", "10\u00A0000", "·", "רק")]);
	});

	it("should keep one direction when a word ends in a line break", () => {
		// GIVEN a Hebrew sentence whose first word ends in a line break, as a transcript can hold
		const words = ["שלום\n", "New", "York", "עולם"];

		// WHEN it's ordered
		const [line] = orderedLines(words, [4]);

		// THEN its first word is still on the right, and its last on the left
		const order = line?.flatMap((piece) => (piece === "gap" ? [] : [piece.word]));
		expect(order).toEqual([3, 1, 2, 0]);
	});

	it("should order Adlam, whose letters take two code units", () => {
		// GIVEN two Adlam words
		// WHEN they're ordered
		// THEN the first is on the right
		expect(drawn("𞤀𞤁 𞤂𞤃")).toEqual([pieces("𞤂𞤃", "·", "𞤀𞤁")]);
	});

	it("should order numbers as Unicode does in Arabic", () => {
		// GIVEN a percentage inside Arabic
		// WHEN it's ordered
		// THEN the sign is on the number's left, as Arabic text shows it
		expect(drawn("ربح 50% في")).toEqual([pieces("في", "·", "%", "50", "·", "ربح")]);
	});

	it("should leave left-to-right text in its order", () => {
		// GIVEN English over two lines
		// WHEN it's ordered
		// THEN each line keeps its words, unmarked
		expect(orderedLines(["one", "two", "three"], [2, 1])).toEqual([
			[{ word: 0, text: "one" }, "gap", { word: 1, text: "two" }],
			[{ word: 2, text: "three" }],
		]);
	});
});
