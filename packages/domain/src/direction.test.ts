import { describe, expect, it } from "vitest";
import {
	CAPTION_LAYOUT,
	cutsOf,
	DEFAULT_MOTION,
	FRAME,
	framesOf,
	hookDuration,
	MAX_ZOOM,
	MOTION_BY_MOMENT,
	motionAt,
	motionCurve,
	motionOf,
	PUNCH,
	type RenderBeat,
} from "./direction.ts";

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

describe("a world's motion speed", () => {
	it("should move a setup beat at half speed when its world says 0.5", () => {
		// GIVEN a 2-second setup beat, as its moment moves it and at half its speed
		const usual = motionCurve(motionOf("setup", undefined), 60);
		const slow = motionCurve(motionOf("setup", undefined, 0.5), 60);

		// WHEN their zooms are compared
		// THEN the slow one zooms half as far over the same frames
		expect(slow.zoom.to - 1).toBeCloseTo((usual.zoom.to - 1) / 2);
	});

	it("should scale the speed before the zoom limit, so a fast long beat never zooms past it", () => {
		// GIVEN a 10-second tension beat at twice its speed
		const curve = motionCurve(motionOf("tension", undefined, 2), 300);

		// WHEN its zoom is read
		// THEN it stops at the limit
		expect(curve.zoom.to).toBeCloseTo(1 + MAX_ZOOM);
	});

	it("should shorten a slow pan around the centre, and keep a fast one inside the image", () => {
		// GIVEN pans at half speed and at twice the speed
		const slow = motionCurve(motionOf("setup", "pan-right", 0.5), 60);
		const fast = motionCurve(motionOf("setup", "pan-right", 2), 60);
		const usual = motionCurve(motionOf("setup", "pan-right"), 60);

		// WHEN their travel is read
		// THEN the slow one travels half as far around the centre, and the fast one as far as usual
		expect(slow.x.to - slow.x.from).toBeCloseTo((usual.x.to - usual.x.from) / 2);
		expect((slow.x.from + slow.x.to) / 2).toBeCloseTo(0.5);
		expect(fast.x).toEqual(usual.x);
	});

	it("should leave a punch-in and a hold as they are, and record no speed of 1", () => {
		// GIVEN beats whose motion doesn't travel by speed
		// WHEN they're moved at half speed
		// THEN they move as without it, and a speed of 1 isn't recorded at all
		expect(motionCurve(motionOf("hook", undefined, 0.5), 60)).toEqual(
			motionCurve(motionOf("hook", undefined), 60),
		);
		expect(motionCurve(motionOf("setup", "hold", 0.5), 60)).toEqual(
			motionCurve(motionOf("setup", "hold"), 60),
		);
		expect(motionOf("setup", undefined, 1)).toEqual(motionOf("setup", undefined));
	});
});

describe("motionAt", () => {
	it("should pan across the image over the beat, from one side to the other", () => {
		// GIVEN a pan to the right over a 3-second beat
		const motion = { type: "pan-right", ratePctPerSec: 3 } as const;

		// WHEN its first and last frames are read
		const first = motionAt(motion, 0, 90);
		const last = motionAt(motion, 89, 90);

		// THEN the view starts near the left edge and ends near the right, centred vertically
		expect(first.x).toBeCloseTo(0.15);
		expect(last.x).toBeCloseTo(0.85);
		expect(first.y).toBe(0.5);
		// AND the zoom stays the same throughout
		expect(first.zoom).toBe(last.zoom);
	});

	it("should land a punch-in after its frames and hold it, starting from the whole image", () => {
		// GIVEN a punch-in over a 3-second beat
		const motion = { type: "push-punch", ratePctPerSec: 0 } as const;

		// WHEN its frames are read
		// THEN it starts at the whole image and holds the punch's zoom from 0.45 s on
		expect(motionAt(motion, 0, 90).zoom).toBe(1);
		expect(motionAt(motion, 14, 90).zoom).toBeCloseTo(1 + PUNCH.zoom);
		expect(motionAt(motion, 89, 90).zoom).toBeCloseTo(1 + PUNCH.zoom);
	});
});

describe("CAPTION_LAYOUT", () => {
	it("should keep captions above every platform's bottom zone", () => {
		// GIVEN Reels, whose interface covers the bottom 672 px of a 1920 px frame
		// THEN the caption block's bottom edge sits higher than that
		expect(CAPTION_LAYOUT.marginBottom).toBeGreaterThan(672);
	});
});

describe("hookDuration", () => {
	it("should show a hook title for two to three seconds, longer for more words", () => {
		// GIVEN hook titles of 3, 6 and 12 words
		const short = hookDuration("Forgive yourself, absurdly");
		const medium = hookDuration("one two three four five six");
		const long = hookDuration("one two three four five six seven eight nine ten eleven twelve");

		// THEN the short one stays the minimum, the long one the maximum
		expect(short).toBe(2);
		expect(long).toBe(3);
		// AND one in between gets reading time for its words
		expect(medium).toBeGreaterThan(short);
		expect(medium).toBeLessThan(long);
	});
});

/** Image beats of `seconds` each, in a row, each cut into as given. */
const beatsOf = (
	...parts: ReadonlyArray<{ cut?: "hard" | "crossfade" | "dip-white"; seconds?: number }>
): ReadonlyArray<RenderBeat> => {
	let start = 0;
	return parts.map(({ seconds = 2, cut }, i) => {
		const beat = {
			start,
			end: start + seconds,
			image: `b${i}.jpg`,
			motion: DEFAULT_MOTION,
			...(cut === undefined ? {} : { cut }),
		};
		start += seconds;
		return beat;
	});
};

describe("cutsOf", () => {
	it("should cut into every beat that asks, except the first and one too short for its window", () => {
		// GIVEN a crossfade into beat 0, a crossfade into a 0.2 s beat, and good cuts elsewhere
		const beats = beatsOf(
			{ cut: "crossfade" },
			{ cut: "crossfade", seconds: 0.2 },
			{ cut: "crossfade" },
			{ cut: "dip-white" },
			{ cut: "hard" },
		);

		// WHEN the cuts that can be drawn are worked out
		// THEN beat 0 and the short beat get none, and a hard cut is no cut
		expect(cutsOf(beats)).toEqual([undefined, undefined, "crossfade", "dip-white", undefined]);
	});

	it("should drop a dip out of a beat shorter than its frames", () => {
		// GIVEN a 0.1 s beat (3 frames) followed by a beat that dips in
		const beats = beatsOf({}, { seconds: 0.1 }, { cut: "dip-white" });

		// WHEN its cut is worked out
		// THEN it has none: its white would reach into the beat before
		expect(cutsOf(beats)[2]).toBeUndefined();
	});
});
