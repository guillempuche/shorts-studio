// One shape for every problem a check reports as data, so an agent reads `layout check`,
// `carousel check` and `draft check` the same way and fixes each by where it is.

import { Schema } from "effect";

export const Problem = Schema.Struct({
	where: Schema.String.annotate({
		description: 'What it\'s in, e.g. "photo-bottom at 1080×1350, title box".',
	}),
	what: Schema.String.annotate({ description: 'What\'s wrong, e.g. "text overflows its box".' }),
	amount: Schema.optionalKey(
		Schema.Finite.annotate({ description: "By how much, when it can be measured." }),
	),
	unit: Schema.optionalKey(
		Schema.String.annotate({ description: 'What `amount` counts, e.g. "px" or "lines".' }),
	),
});
export type Problem = typeof Problem.Type;

/** `0:12.4`: minutes and seconds to a tenth, as people read a time in a video. */
export const clockTime = (seconds: number): string => {
	const tenths = Math.floor(seconds * 10 + 1e-6);
	const minutes = Math.floor(tenths / 600);
	const rest = (tenths % 600) / 10;
	return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
};

/**
 * Where a caption is, by its words and when it starts: `words 41–44 (0:12.4)`. Caption numbers
 * move when a break moves, word numbers don't. Words are numbered from 0, as in the transcript.
 */
export const wordsWhere = (first: number, last: number, startSec: number): string =>
	`${first === last ? `word ${first}` : `words ${first}–${last}`} (${clockTime(startSec)})`;

/** Where a beat is: `beat 4 (0:12.4)`, numbered from 0. */
export const beatWhere = (index: number, startSec: number): string =>
	`beat ${index} (${clockTime(startSec)})`;

/** Several beats by number: `beat 4`, or `beats 1, 4`. */
export const beatsNamed = (beats: ReadonlyArray<number>): string =>
	beats.length === 1 ? `beat ${beats[0]}` : `beats ${beats.join(", ")}`;

/** One line per problem, for a message a person reads. */
export const problemLines = (problems: ReadonlyArray<Problem>): string =>
	problems
		.map(
			({ where, what, amount, unit }) =>
				`- ${where}: ${what}${amount === undefined ? "" : ` (${amount}${unit === undefined ? "" : ` ${unit}`})`}`,
		)
		.join("\n");
