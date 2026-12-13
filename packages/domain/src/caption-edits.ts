// Caption edits an agent makes after reading a preview or a check: a word's spelling, a filler
// word dropped, a caption break added or taken away. They're stored apart from the transcript,
// by word number, and keyed to the transcript they were made on, so new words never get them.
//
// The captions are built in one order, so an edit moves only what it names: group the
// transcript's own words, then move breaks, then change or drop words, then time the captions.
// A longer word never regroups its neighbours; its caption may go over the limits, and
// `draft check` says so.

import { Schema } from "effect";
import { type CaptionGroup, textOf, timeGroups, wordGroups } from "./captions.ts";
import type { Word } from "./post.ts";
import { CAPTION_LIMITS } from "./story/numbers.ts";

/** A transcript word with its number in the transcript, from 0, which edits never change. */
export interface IndexedWord extends Word {
	readonly index: number;
}

/** A caption with its words' transcript numbers. */
export type EditedCaption = Omit<CaptionGroup, "words"> & {
	readonly words: ReadonlyArray<IndexedWord>;
};

const WordNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * Characters a caption word can't hold: ASS reads braces and backslashes as commands, a line
 * break would split the caption, and bidi overrides and zero-width marks hide what it says.
 */
const SHOWABLE = /^[^{}\\\r\n\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF]*$/u;

/**
 * A caption word as post.json may hold it. No length rule here: the caption limits are tuned
 * from use, and a fix saved under today's limit must still load after a lower one.
 */
const StoredCaptionText = Schema.String.check(
	Schema.isPattern(/\S/u, { message: "The new text is empty: use --drop to remove a word." }),
	Schema.isPattern(SHOWABLE, {
		message:
			"The new text has a character captions can't show: a brace, a backslash, a line break, or a bidi or zero-width mark.",
	}),
);

/** A caption word as a fix's `--text` may give it: as stored, and no longer than a whole caption. */
export const CaptionText = StoredCaptionText.check(
	Schema.isMaxLength(CAPTION_LIMITS.maxChars, {
		message: `The new text is longer than a whole caption (${CAPTION_LIMITS.maxChars} characters).`,
	}),
);

/** A word's new text, or the word dropped. `from` is the word as it was when edited. */
export const WordEdit = Schema.Union([
	Schema.Struct({ word: WordNumber, from: Schema.String, text: StoredCaptionText }),
	Schema.Struct({ word: WordNumber, from: Schema.String, drop: Schema.Literal(true) }),
]);
export type WordEdit = typeof WordEdit.Type;

export const CaptionEdits = Schema.Struct({
	/** The hash of the transcript the edits were made on; on another one they don't apply. */
	transcriptHash: Schema.String,
	words: Schema.Array(WordEdit),
	/** Caption breaks after these words, added to or taken from the ones grouping makes. */
	breaks: Schema.Struct({
		added: Schema.Array(WordNumber),
		removed: Schema.Array(WordNumber),
	}),
});
export type CaptionEdits = typeof CaptionEdits.Type;

export const NO_EDITS = (transcriptHash: string): CaptionEdits => ({
	transcriptHash,
	words: [],
	breaks: { added: [], removed: [] },
});

export const isEmpty = (edits: CaptionEdits): boolean =>
	edits.words.length === 0 && edits.breaks.added.length === 0 && edits.breaks.removed.length === 0;

/** The edits that apply to the transcript whose bytes hash to `transcriptHash`, if any. */
export const editsFor = (
	edits: CaptionEdits | undefined,
	transcriptHash: string,
): CaptionEdits | undefined =>
	edits !== undefined && edits.transcriptHash === transcriptHash && !isEmpty(edits)
		? edits
		: undefined;

/** How many edits were made on another transcript, and so aren't applied. */
export const staleEdits = (edits: CaptionEdits | undefined, transcriptHash: string): number =>
	edits === undefined || edits.transcriptHash === transcriptHash
		? 0
		: edits.words.length + edits.breaks.added.length + edits.breaks.removed.length;

/** The words split at these breaks: after each word whose number is in `breaks`. */
const splitAt = (
	words: ReadonlyArray<IndexedWord>,
	breaks: ReadonlySet<number>,
): Array<Array<IndexedWord>> => {
	const groups: Array<Array<IndexedWord>> = [];
	let current: Array<IndexedWord> = [];
	for (const word of words) {
		current.push(word);
		if (breaks.has(word.index)) {
			groups.push(current);
			current = [];
		}
	}
	if (current.length > 0) groups.push(current);
	return groups;
};

/** The breaks grouping made, moved as the edits say. A removed break that isn't there is ignored. */
const applyBreakEdits = (
	groups: ReadonlyArray<ReadonlyArray<IndexedWord>>,
	breaks: CaptionEdits["breaks"],
): Array<Array<IndexedWord>> => {
	const groupingBreaks = groups.slice(0, -1).map((group) => (group.at(-1) as IndexedWord).index);
	const removed = new Set(breaks.removed);
	return splitAt(
		groups.flat(),
		new Set([...groupingBreaks.filter((index) => !removed.has(index)), ...breaks.added]),
	);
};

/** Each word with its edit: new text, or left out when dropped. An edit whose word changed is ignored. */
const applyWordEdits = (
	group: ReadonlyArray<IndexedWord>,
	edits: ReadonlyArray<WordEdit>,
): Array<IndexedWord> => {
	const byWord = new Map(edits.map((edit) => [edit.word, edit]));
	return group.flatMap((word) => {
		const edit = byWord.get(word.index);
		if (edit === undefined || edit.from !== word.text) return [word];
		return "drop" in edit ? [] : [{ ...word, text: edit.text }];
	});
};

/** The captions of `words` with `edits` applied (none: as grouping makes them), timed. */
export const editedCaptions = (
	words: ReadonlyArray<Word>,
	edits: CaptionEdits | undefined,
): ReadonlyArray<EditedCaption> => {
	const indexed = words.map((word, index) => ({ ...word, index }));
	const grouped = wordGroups(indexed);
	if (edits === undefined) return timeGroups(grouped);
	return timeGroups(
		applyBreakEdits(grouped, edits.breaks)
			.map((group) => applyWordEdits(group, edits.words))
			.filter((group) => group.length > 0),
	);
};

/** What's wrong with a caption's length, or nothing: too many words, or too many characters. */
export const overLimits = (
	words: ReadonlyArray<Word>,
): ReadonlyArray<{ readonly what: string; readonly amount: number; readonly unit: string }> => {
	const characters = textOf(words).length;
	return [
		...(words.length > CAPTION_LIMITS.maxWords
			? [
					{
						what: "too many words",
						amount: words.length - CAPTION_LIMITS.maxWords,
						unit: "words",
					},
				]
			: []),
		...(characters > CAPTION_LIMITS.maxChars
			? [
					{
						what: "too many characters",
						amount: characters - CAPTION_LIMITS.maxChars,
						unit: "characters",
					},
				]
			: []),
	];
};

/** The caption that shows word `word`, if any shows it. */
export const captionOf = (
	captions: ReadonlyArray<EditedCaption>,
	word: number,
): EditedCaption | undefined =>
	captions.find((caption) => caption.words.some((shown) => shown.index === word));

/**
 * `edits` with word `word` set to `text`, or dropped; back to the transcript's word removes it.
 * Only records the edit: `editedCaptions` applies it.
 */
export const withWordEdit = (
	edits: CaptionEdits,
	word: IndexedWord,
	change: { readonly text: string } | { readonly drop: true },
): CaptionEdits => {
	const others = edits.words.filter((edit) => edit.word !== word.index);
	const unchanged = "text" in change && change.text === word.text;
	return {
		...edits,
		words: unchanged ? others : [...others, { word: word.index, from: word.text, ...change }],
	};
};

/**
 * `edits` with the captions on either side of word `word` joined: every break from `word` up to
 * `nextShown`, the next caption's first word, is taken away. A caption whose last words were
 * dropped still ends where grouping put it, after the last dropped one.
 */
export const withJoin = (edits: CaptionEdits, word: number, nextShown: number): CaptionEdits =>
	Array.from({ length: nextShown - word }, (_, i) => word + i).reduce(
		(joined, index) => withBreak(joined, index, true),
		edits,
	);

/**
 * `edits` with a break after word `word` added, or taken away with `join`. Undoing an earlier
 * edit cancels it instead of recording the opposite one. Only records it: `editedCaptions`
 * applies it.
 */
export const withBreak = (edits: CaptionEdits, word: number, join: boolean): CaptionEdits => {
	const without = (list: ReadonlyArray<number>) => list.filter((index) => index !== word);
	const { added, removed } = edits.breaks;
	return {
		...edits,
		breaks: join
			? { added: without(added), removed: added.includes(word) ? removed : [...removed, word] }
			: { added: removed.includes(word) ? added : [...added, word], removed: without(removed) },
	};
};
