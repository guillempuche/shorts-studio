// Makes a word wider than its box fit, for Takumi to draw. Such a word (a link, a long compound)
// would otherwise run past both sides of its box. Slightly smaller text may hold it whole. If not,
// it breaks at its own separators, the text shrinks further, and only then is the word cut.

import { hasRightToLeft } from "@shorts-studio/domain/text-direction";
import { RIGHT_TO_LEFT_MARK } from "./text-order.ts";

/** Where Takumi may start a new line, drawn as nothing. */
const MAY_BREAK = "\u200B";

const LETTER_OR_DIGIT = "[\\p{L}\\p{N}]";
/** The end of a letter or digit: a Hindi vowel sign or a separate accent is part of it. */
const ITS_END = "[\\p{L}\\p{N}\\p{M}]";
const SEPARATOR = "[/\\\\?&=#_~|+,;:@-]";
/** Matches places between two characters, never the characters themselves. */
const BREAK_PLACES = new RegExp(
	[
		// After separators within the word, so "#" or "@" isn't left alone, but not in 1,000 or 12:30.
		`(?<=${ITS_END}${SEPARATOR}+)(?<!\\p{N}[,:](?=\\p{N}))(?=${LETTER_OR_DIGIT})`,
		// Before a dot, so no line reads as a whole other address, but not in 1.5.
		`(?<=${ITS_END})(?=\\.${LETTER_OR_DIGIT})(?!(?<=\\p{N})\\.\\p{N})`,
		// Between a hashtag's words, but not in iPhone.
		`(?<=${ITS_END}\\p{Ll}\\p{M}*)(?=\\p{Lu}\\p{M}*${LETTER_OR_DIGIT})`,
		// Before each escaped letter of a web address, such as %D7.
		`(?<=${ITS_END})(?=%[0-9A-Fa-f]{2})`,
	].join("|"),
	"gu",
);

/** `word`, with the places a reader expects it to break marked. */
export const withBreaks = (word: string): string => word.replace(BREAK_PLACES, MAY_BREAK);

/**
 * `word` as Takumi draws it over several lines. Takumi puts a sign that starts the word, such as
 * "#", at the left end, unless a mark says the word reads from the right.
 */
export const brokenWord = (word: string): string => {
	const firstLetter = word.match(/\p{L}/u)?.[0] ?? "";
	const mark = hasRightToLeft(firstLetter) ? RIGHT_TO_LEFT_MARK : "";
	return `${mark}${withBreaks(word)}${mark}`;
};

/**
 * How a word wider than its box breaks: between its parts, or `anywhere` when a part alone is
 * wider than the box at the smallest size. A word that smaller text holds whole doesn't break.
 */
export type WordBreak = "parts" | "anywhere";

/** What a text's long words need: its size, as a share of its own, and how each of them breaks. */
export interface LongWords {
	readonly scale: number;
	/** By the word's number in the text. */
	readonly breaks: ReadonlyMap<number, WordBreak>;
}

/** Text whose words all fit: drawn as its look sets it. */
export const AS_SET: LongWords = { scale: 1, breaks: new Map() };
