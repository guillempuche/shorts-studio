// The part of caption-edits's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/caption-edits.ts.

import { Schema } from "effect";

export const WordNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * Characters a caption word can't hold: ASS reads braces and backslashes as commands, a line
 * break would split the caption, and bidi overrides and zero-width marks hide what it says.
 */
export const SHOWABLE = /^[^{}\\\r\n\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF]*$/u;

/**
 * A caption word as post.json may hold it. No length rule here: the caption limits are tuned
 * from use, and a fix saved under today's limit must still load after a lower one.
 */
export const StoredCaptionText = Schema.String.check(
	Schema.isPattern(/\S/u, { message: "The new text is empty: use --drop to remove a word." }),
	Schema.isPattern(SHOWABLE, {
		message:
			"The new text has a character captions can't show: a brace, a backslash, a line break, or a bidi or zero-width mark.",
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
