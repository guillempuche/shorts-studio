import { describe, expect, it } from "vitest";
import { beatTimesOf } from "./aubio.ts";

describe("beatTimesOf", () => {
	it("should read one beat time a line, leaving out what isn't one", () => {
		// GIVEN aubiotrack's output, with a blank line and a warning
		const stdout = "1.509773\n2.007642\n\nAUBIO WARNING: something\n2.505510\n";

		// WHEN it's read
		// THEN the times come back in order
		expect(beatTimesOf(stdout)).toEqual([1.509773, 2.007642, 2.50551]);
	});
});
