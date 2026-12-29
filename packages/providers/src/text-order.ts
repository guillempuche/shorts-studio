// Puts the words of each line in the order they're read, for text that mixes directions ("أحب New
// York كثيرا"). Takumi draws every word on its own, so each can take its colour, and orders
// letters only within one. The order across words is Unicode's bidirectional algorithm (UAX 9),
// from bidi-js, applied to the whole text and then to each line.

import { hasRightToLeft } from "@shorts-studio/domain/text-direction";
import bidiFactory from "bidi-js";
import { Array as Arr } from "effect";

const bidi = bidiFactory();

/** Marks its neighbours as right to left: around a piece, its punctuation and brackets follow. */
export const RIGHT_TO_LEFT_MARK = "\u200F";

/**
 * Letters of one word that read one way, or the gap between two words. A word too long for a line
 * is one piece that `wraps`: Takumi breaks it, and orders its letters.
 */
export type Piece = { readonly word: number; readonly text: string; readonly wraps?: true } | "gap";

/**
 * A character of one code unit that orders as `char` does. bidi-js reads code units, so it would
 * take each half of an emoji, or of an Adlam letter, for a left-to-right letter. A flag's halves
 * are left-to-right letters in Unicode too, unlike other emoji. A line break or tab within a word,
 * drawn as a space, would start a new paragraph or column with a direction of its own.
 */
const standIn = (char: string): string => {
	// UAX 9's paragraph (B) and segment (S) separators.
	const bidiClass = bidi.getBidiCharTypeName(char);
	if (bidiClass === "B" || bidiClass === "S") return " ";
	if (char.length === 1) return char;
	if (hasRightToLeft(char)) return "א";
	return /[\p{L}\p{N}\p{Regional_Indicator}]/u.test(char) ? "a" : "☺";
};

/** A character of the text, the word it's in (none for a space between two), and its UAX 9 level. */
interface Letter {
	readonly char: string;
	readonly word: number | undefined;
	readonly level: number;
}

const inOnePiece = (a: Letter, b: Letter): boolean =>
	a.word !== undefined && a.word === b.word && a.level === b.level;

const pieceOf = (letters: Arr.NonEmptyArray<Letter>): Piece => {
	const { word, level } = Arr.headNonEmpty(letters);
	if (word === undefined) return "gap";
	const drawn = letters.map(({ char }) => char);
	// UAX 9 gives right-to-left letters odd levels.
	if (level % 2 === 0) return { word, text: drawn.join("") };
	// Back in reading order: Takumi orders the letters within a piece itself.
	const text = drawn.toReversed().join("");
	return { word, text: `${RIGHT_TO_LEFT_MARK}${text}${RIGHT_TO_LEFT_MARK}` };
};

/**
 * `words`, broken into lines of `lineLengths` words, as the pieces of each line from left to
 * right. A piece keeps its word's number, so it can take that word's colour.
 */
export const orderedLines = (
	words: ReadonlyArray<string>,
	lineLengths: ReadonlyArray<number>,
): ReadonlyArray<ReadonlyArray<Piece>> => {
	// One entry per character, with a space between words that belongs to neither.
	const chars = words.flatMap((word, i) => [
		...(i === 0 ? [] : [{ word: undefined, char: " " }]),
		...Array.from(word, (char) => ({ word: i, char })),
	]);
	const text = chars.map(({ char }) => standIn(char)).join("");
	// The direction of the whole text, not of each line, decides where its punctuation goes.
	const levels = bidi.getEmbeddingLevels(text);
	const letters = chars.map((char, i): Letter => ({ ...char, level: levels.levels[i] ?? 0 }));

	let firstWord = 0;
	return lineLengths.map((length) => {
		const lastWord = firstWord + length - 1;
		const start = letters.findIndex(({ word }) => word === firstWord);
		const end = letters.findLastIndex(({ word }) => word === lastWord);
		firstWord += length;

		// bidi-js gives the whole text's indices, with only this line's put in order.
		const line = bidi
			.getReorderedIndices(text, levels, start, end)
			.slice(start, end + 1)
			.flatMap((index) => letters[index] ?? []);
		return Arr.isArrayNonEmpty(line) ? Arr.groupWith(line, inOnePiece).map(pieceOf) : [];
	});
};
