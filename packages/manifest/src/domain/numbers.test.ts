import { describe, expect, it } from "vitest";
import { FRAME, framesOf } from "./numbers.ts";

describe("framesOf", () => {
	it("should give the beats exactly the frames the audio needs, with no drift", () => {
		// GIVEN beats that don't start and end on whole frames
		const beats = [
			{ start: 0, end: 1.234 },
			{ start: 1.234, end: 2.951 },
			{ start: 2.951, end: 60.4 },
		];

		// WHEN their frames are counted
		const total = beats.reduce((sum, beat) => sum + framesOf(beat), 0);

		// THEN they add up to the audio's length in frames
		expect(total).toBe(Math.round(60.4 * FRAME.fps));
	});
});
