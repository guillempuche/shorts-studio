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
