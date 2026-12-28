import { describe, expect, it } from "vitest";
import { hasRightToLeft, textOrderOf } from "./text-direction.ts";

describe("hasRightToLeft", () => {
	it("should find right-to-left letters anywhere in a text", () => {
		// GIVEN Arabic alone, Hebrew after English, and Adlam, whose letters take two code units
		// WHEN each is checked
		// THEN all have right-to-left letters
		expect(hasRightToLeft("مرحبا")).toBe(true);
		expect(hasRightToLeft("Hello שלום")).toBe(true);
		expect(hasRightToLeft("𞤀𞤁𞤂")).toBe(true);
	});

	it("should find none in left-to-right scripts, digits and emoji", () => {
		// GIVEN texts without a right-to-left letter
		// WHEN each is checked
		// THEN none has one
		for (const text of ["Bon dia", "नमस्ते", "日本", "50% 🔥", ""]) {
			expect(hasRightToLeft(text), text).toBe(false);
		}
	});
});

describe("textOrderOf", () => {
	it("should be part of a look when anything stands among right-to-left letters", () => {
		// GIVEN Arabic or Hebrew with an English name, a last mark, a number, an emoji and a no-break space
		// WHEN each look's share is worked out
		// THEN it records how text is ordered
		for (const text of ["أحب New York", "מה זה?", "גיל 50", "كتاب 🔥", "\u00A0שלום"]) {
			expect(textOrderOf(["Hello", text]), text).toEqual({ textOrder: 1 });
		}
	});

	it("should be no part of a look whose texts each keep to one direction", () => {
		// GIVEN texts that draw the same whatever the order's version: left-to-right ones, and
		// Arabic (with its vowel marks), Hebrew and Adlam with nothing but letters and spaces
		// WHEN their look's share is worked out
		// THEN it records nothing, also for a set that has both kinds
		const texts = ["Bon dia, 50% 🔥", "مَرْحَبًا بالعالم", "שלום עולם", "𞤀𞤁 𞤂𞤃", ""];
		expect(textOrderOf(texts)).toEqual({});
	});
});
