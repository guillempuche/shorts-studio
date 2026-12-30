// How a transcript's words group into captions: at most a few words, cut at pauses and sentence
// ends, by story's caption limits. Renderers draw these groups; they don't decide them.

import type { Word } from "@shorts-studio/manifest";
import { CAPTION_LIMITS } from "./numbers.ts";

export interface CaptionGroup {
	readonly start: number;
	readonly end: number;
	readonly text: string;
	/** The words with their own timings, for word-by-word highlighting. */
	readonly words: ReadonlyArray<Word>;
}

export const PUNCTUATION_END = /[.!?,;:…]$/;

/** Captions closer than this to the next one stay up until it appears, to avoid flicker. */
export const BRIDGE_SEC = 0.5;

export const textOf = (words: ReadonlyArray<Word>): string => words.map((w) => w.text).join(" ");

/** Whether `after` can follow `before` in one caption: within the limits, with no pause between. */
export const fits = (before: ReadonlyArray<Word>, after: ReadonlyArray<Word>): boolean =>
	before.length + after.length <= CAPTION_LIMITS.maxWords &&
	textOf([...before, ...after]).length <= CAPTION_LIMITS.maxChars &&
	(after[0] as Word).start - (before.at(-1) as Word).end < CAPTION_LIMITS.pauseSec;

/**
 * Groups words into captions within the reading limits, untimed. Generic, so words carrying their
 * transcript index (caption edits) keep it.
 */
export const wordGroups = <W extends Word>(words: ReadonlyArray<W>): Array<Array<W>> => {
	const raw: Array<Array<W>> = [];
	let current: Array<W> = [];
	words.forEach((word, i) => {
		const next = words[i + 1];
		// Start a new caption rather than overflow the two lines.
		if (current.length > 0 && textOf([...current, word]).length > CAPTION_LIMITS.maxChars) {
			raw.push(current);
			current = [];
		}
		current.push(word);
		const first = current[0] as W;
		const breakHere =
			next === undefined ||
			current.length >= CAPTION_LIMITS.maxWords ||
			word.end - first.start >= CAPTION_LIMITS.maxSec ||
			next.start - word.end >= CAPTION_LIMITS.pauseSec ||
			PUNCTUATION_END.test(word.text);
		if (breakHere) {
			raw.push(current);
			current = [];
		}
	});

	// A word on its own is hard to follow, unless it ends the audio. It joins a neighbouring
	// caption only within the limits and without a pause between them, so no caption spans one.
	const merged: Array<Array<W>> = [];
	let carried: Array<W> = [];
	raw.forEach((rawGroup, i) => {
		const group = [...carried, ...rawGroup];
		carried = [];
		const previous = merged.at(-1);
		const next = raw[i + 1];
		if (group.length === 1 && next !== undefined) {
			if (previous !== undefined && fits(previous, group)) {
				previous.push(...group);
				return;
			}
			// A full caption gives up its last word instead, if it keeps two and that word doesn't
			// end a phrase.
			const lent = previous?.at(-1);
			if (
				previous !== undefined &&
				lent !== undefined &&
				previous.length > 2 &&
				!PUNCTUATION_END.test(lent.text) &&
				fits([lent], group)
			) {
				previous.pop();
				merged.push([lent, ...group]);
				return;
			}
			// Or it opens the caption after it.
			if (fits(group, next)) {
				carried = group;
				return;
			}
		}
		merged.push(group);
	});
	return merged;
};

/**
 * Times each group from the words it shows: long enough to read, bridged to the next caption when
 * the gap is short, and never overlapping it.
 */
export const timeGroups = <W extends Word>(
	groups: ReadonlyArray<ReadonlyArray<W>>,
): ReadonlyArray<Omit<CaptionGroup, "words"> & { readonly words: ReadonlyArray<W> }> =>
	groups.map((group, i) => {
		const start = (group[0] as Word).start;
		const spokenEnd = (group.at(-1) as Word).end;
		const next = groups[i + 1];
		const nextStart = next === undefined ? Number.POSITIVE_INFINITY : (next[0] as Word).start;
		// Long enough to read (characters per second, and a floor), without overlapping the next.
		const readable = Math.max(
			CAPTION_LIMITS.minSec,
			textOf(group).length / CAPTION_LIMITS.maxCharsPerSec,
		);
		let end = Math.max(spokenEnd, start + readable);
		if (nextStart - spokenEnd < BRIDGE_SEC) end = Math.max(end, nextStart);
		end = Math.min(end, nextStart);
		return { start, end, text: textOf(group), words: group };
	});
