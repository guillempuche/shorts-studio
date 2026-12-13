import { describe, expect, it } from "vitest";
import { DEFAULT_MOTION, MOTION_BY_MOMENT, motionOf } from "./numbers.ts";

describe("motionOf", () => {
	it("should hold a vulnerable moment almost still and punch into a twist", () => {
		// GIVEN a vulnerable beat and a twist beat
		// WHEN their motions are chosen
		// THEN the vulnerable one pushes in slowly and the twist punches in
		expect(motionOf("vulnerable", undefined)).toEqual({ type: "push-slow", ratePctPerSec: 1 });
		expect(motionOf("twist", undefined).type).toBe("push-punch");
	});

	it("should let a beat's motion replace its moment's, at the moment's speed", () => {
		// GIVEN a payoff beat told to drift up
		// WHEN its motion is chosen
		const motion = motionOf("payoff", "drift-up");

		// THEN it drifts up at the payoff's speed
		expect(motion).toEqual({
			type: "drift-up",
			ratePctPerSec: MOTION_BY_MOMENT.payoff.ratePctPerSec,
		});
	});

	it("should give a replaced motion the default speed when the moment's own has none", () => {
		// GIVEN a hook beat, whose punch-in has no speed, told to push in slowly
		// WHEN its motion is chosen
		const motion = motionOf("hook", "push-slow");

		// THEN it moves at the default speed instead of standing still
		expect(motion).toEqual({ type: "push-slow", ratePctPerSec: DEFAULT_MOTION.ratePctPerSec });
	});

	it("should use the default motion for a beat with no moment", () => {
		// GIVEN a beat with no moment and no motion of its own
		// WHEN its motion is chosen
		// THEN it gets the default motion
		expect(motionOf(undefined, undefined)).toEqual(DEFAULT_MOTION);
	});
});
