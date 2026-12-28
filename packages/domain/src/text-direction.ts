// Which way text reads. Text with right-to-left letters has its lines put in order
// (providers/src/text-order.ts); its look records that order when it can change the picture.

/** A letter of a script read right to left (Arabic, Hebrew…). */
const RIGHT_TO_LEFT =
	/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** Whether any letter of `text` reads right to left. */
export const hasRightToLeft = (text: string): boolean => RIGHT_TO_LEFT.test(text);

/**
 * Text of right-to-left letters, their marks and ordinary spaces alone. Anything else, even a digit
 * or a no-break space, can take its place from the order of the whole line.
 */
const ONLY_RIGHT_TO_LEFT = new RegExp(
	`^(?:(?=\\p{L})${RIGHT_TO_LEFT.source}|\\p{Mn}|[ \\t\\n\\r])*$`,
	"u",
);

/** What a look hashes for how its texts are ordered, or nothing. */
export type TextOrder = { readonly textOrder?: number };

/**
 * The order of text that mixes directions, or has punctuation or digits among right-to-left
 * letters. Bump when it's ordered or drawn differently. Version 1 drew right-to-left letters alone
 * as they were drawn before it: if a later one doesn't, `textOrderOf` must give them an order too.
 */
export const MIXED_TEXT_ORDER: TextOrder = { textOrder: 1 };

/**
 * What a look hashes for how its texts are ordered. Nothing for texts that draw the same whatever
 * the version, so their looks don't change with it: those without right-to-left letters, and those
 * with nothing else.
 */
export const textOrderOf = (texts: ReadonlyArray<string>): TextOrder =>
	texts.some((text) => hasRightToLeft(text) && !ONLY_RIGHT_TO_LEFT.test(text))
		? MIXED_TEXT_ORDER
		: {};
