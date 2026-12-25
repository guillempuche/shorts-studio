import { describe, expect, it } from "vitest";
import { beatWhere, clockTime, problemLines, wordsWhere } from "./problems.ts";

describe("where a problem is", () => {
	it("should name captions by their words and start, and beats by number and start", () => {
		// GIVEN a caption of words 41 to 44 from 12.4 s, one of word 7 alone, and beat 4 at 72.05 s
		// WHEN each is named
		// THEN words and beats are numbered as given, and times read as minutes and seconds
		expect(wordsWhere(41, 44, 12.4)).toBe("words 41–44 (0:12.4)");
		expect(wordsWhere(7, 7, 3)).toBe("word 7 (0:03.0)");
		expect(beatWhere(4, 72.05)).toBe("beat 4 (1:12.0)");
	});

	it("should cut a time down to its tenth, never round it up past the frame shown", () => {
		// GIVEN 12.39 s
		// WHEN it's written
		// THEN it reads 0:12.3
		expect(clockTime(12.39)).toBe("0:12.3");
	});

	it("should list problems one per line with their amount", () => {
		// GIVEN two problems, one measured
		// WHEN they're listed
		// THEN each has its line
		expect(
			problemLines([
				{ where: "the hook", what: "emoji", amount: 1, unit: "emoji" },
				{ where: "beat 2 (0:04.0)", what: "no image or clip" },
			]),
		).toBe("- the hook: emoji (1 emoji)\n- beat 2 (0:04.0): no image or clip");
	});
});
