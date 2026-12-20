import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	coversBeat,
	framesAvailable,
	latestStartFor,
	onFrame,
	soundOf,
	workingSize,
} from "./clip.ts";
import { carryClips, clipsFromOthers } from "./manifest/beat-clips.ts";
import { BeatClip } from "./manifest/clip.ts";
import type { Beat } from "./post.ts";

const clip = (fields: Partial<BeatClip> = {}): BeatClip => ({
	file: "clips/a.mp4",
	hash: "h",
	sourceHash: "s",
	source: "walk.mov",
	from: 0,
	frames: 90,
	hasSound: true,
	focus: { x: 0.5, y: 0.5 },
	sound: "mute",
	origin: "mine",
	...fields,
});

const beat = (index: number, start: number, end: number, fields: Partial<Beat> = {}): Beat => ({
	index,
	start,
	end,
	text: "",
	...fields,
});

describe("workingSize", () => {
	it("should keep a portrait 1080×1920 clip as it is", () => {
		// GIVEN a clip the size of the frame
		// WHEN its working size is worked out
		const size = workingSize({ width: 1080, height: 1920 });

		// THEN nothing is scaled or cropped away
		expect(size).toEqual({ width: 1080, height: 1920, keptWidth: 1, keptHeight: 1, scale: 1 });
	});

	it("should keep about a third of a landscape clip's width", () => {
		// GIVEN a 1920×1080 clip
		// WHEN its working size is worked out
		const size = workingSize({ width: 1920, height: 1080 });

		// THEN it's scaled to the frame's height, and the crop keeps about a third of its width
		expect(size.height).toBe(1920);
		expect(size.width).toBe(3414);
		expect(size.keptWidth).toBeCloseTo(0.316, 3);
		expect(size.keptHeight).toBe(1);
	});

	it("should enlarge a 720p clip and say by how much", () => {
		// GIVEN a portrait clip smaller than the frame
		// WHEN its working size is worked out
		const size = workingSize({ width: 720, height: 1280 });

		// THEN it's enlarged 1.5 times to exactly the frame
		expect(size).toMatchObject({ width: 1080, height: 1920, scale: 1.5 });
	});

	it("should give even sizes no smaller than the frame for odd shapes", () => {
		// GIVEN clips of odd sizes
		for (const shown of [
			{ width: 1081, height: 1919 },
			{ width: 999, height: 2001 },
			{ width: 4032, height: 3024 },
		]) {
			// WHEN their working sizes are worked out
			const size = workingSize(shown);

			// THEN both sides are even and the crop fits
			expect(size.width % 2).toBe(0);
			expect(size.height % 2).toBe(0);
			expect(size.width).toBeGreaterThanOrEqual(1080);
			expect(size.height).toBeGreaterThanOrEqual(1920);
		}
	});
});

describe("framesAvailable", () => {
	it("should count the frames from the start to the end", () => {
		// GIVEN a clip of 4 s started at 1.5 s
		// WHEN its frames are counted
		// THEN 2.5 s of frames remain
		expect(framesAvailable(4, 1.5)).toBe(75);
	});

	it("should stop at 60 seconds after the start", () => {
		// GIVEN a 10-minute clip
		// WHEN its frames are counted from 30 s
		// THEN the working copy keeps only 60 s
		expect(framesAvailable(600, 30)).toBe(1800);
	});

	it("should give none for a start past the end", () => {
		// GIVEN a 4 s clip
		// WHEN it starts at 5 s
		// THEN there's nothing left
		expect(framesAvailable(4, 5)).toBe(0);
	});
});

describe("coversBeat", () => {
	it("should cover a beat with at least as many frames as the beat", () => {
		// GIVEN a beat of 3 s (90 frames)
		const threeSeconds = { start: 1, end: 4 };

		// WHEN clips of 90 and 89 frames are checked
		// THEN only the first covers it
		expect(coversBeat({ frames: 90 }, threeSeconds)).toBe(true);
		expect(coversBeat({ frames: 89 }, threeSeconds)).toBe(false);
	});

	it("should cover any beat when it holds its last frame", () => {
		// GIVEN a short clip with hold
		// WHEN it's checked against a long beat
		// THEN it covers it
		expect(coversBeat({ frames: 10, hold: true }, { start: 0, end: 6 })).toBe(true);
	});
});

describe("latestStartFor", () => {
	it("should give the latest whole frame that still covers the beat", () => {
		// GIVEN a clip of 4 s and a beat of 3 s
		// WHEN the latest start is asked for
		// THEN it's 1 s
		expect(latestStartFor(4, { start: 2, end: 5 })).toBe(1);
	});

	it("should give nothing when the clip is shorter than the beat", () => {
		// GIVEN a clip of 2 s and a beat of 3 s
		// WHEN the latest start is asked for
		// THEN no start covers it
		expect(latestStartFor(2, { start: 0, end: 3 })).toBeUndefined();
	});
});

describe("onFrame", () => {
	it("should snap a start to the frame it falls on", () => {
		// GIVEN starts between frames
		// WHEN they're snapped
		// THEN they land on whole frames, and nearly equal starts land on the same one
		expect(onFrame(2.5)).toBe(2.5);
		expect(onFrame(2.5000001)).toBe(2.5);
		expect(onFrame(0.02)).toBeCloseTo(1 / 30, 9);
	});
});

describe("soundOf", () => {
	it("should play a clip's sound only when asked, it has some, and it's not someone else's", () => {
		// GIVEN clips with different sound settings
		// WHEN their sound is worked out
		// THEN only an own clip set to under plays
		expect(soundOf(clip({ sound: "under" }), false)).toBe("under");
		expect(soundOf(clip({ sound: "mute" }), false)).toBe("mute");
		expect(soundOf(clip({ sound: "under", hasSound: false }), false)).toBe("mute");
		expect(soundOf(clip({ sound: "under", origin: "others" }), false)).toBe("mute");
		expect(soundOf(clip({ sound: "under", origin: "ai" }), false)).toBe("under");
	});

	it("should mute every clip when told to", () => {
		// GIVEN a clip whose sound plays under
		// WHEN every clip is muted
		// THEN it's muted
		expect(soundOf(clip({ sound: "under" }), true)).toBe("mute");
	});
});

describe("clipsFromOthers", () => {
	it("should name the beats whose clip is someone else's", () => {
		// GIVEN beats with own, others' and no clips
		const beats = [
			beat(0, 0, 2, { clip: clip() }),
			beat(1, 2, 4, { clip: clip({ origin: "others" }) }),
			beat(2, 4, 6),
		];

		// WHEN the beats with others' clips are named
		// THEN only beat 1 is
		expect(clipsFromOthers(beats)).toEqual([1]);
	});
});

describe("carryClips", () => {
	it("should keep a clip on the new beat that starts on its old beat's first frame", () => {
		// GIVEN beats 1 and 2 with clips
		const before = [
			beat(0, 0, 2),
			beat(1, 2, 4.5, { clip: clip({ file: "clips/one.mp4" }) }),
			beat(2, 4.5, 6, { clip: clip({ file: "clips/two.mp4" }) }),
		];

		// WHEN the beats are cut again, and only beat 1's start (2 s) still starts a beat
		const after = [beat(0, 0, 2), beat(1, 2.01, 3.5), beat(2, 3.5, 6)];
		const { items, dropped } = carryClips(before, after);

		// THEN beat 1's clip stays (2.01 s is the same frame), and beat 2's is dropped and named
		expect(items[1]?.clip?.file).toBe("clips/one.mp4");
		expect(items[2]?.clip).toBeUndefined();
		expect(dropped).toEqual([{ beat: 2, file: "clips/two.mp4" }]);
	});

	it("should drop nothing when there are no clips", () => {
		// GIVEN beats without clips
		const before = [beat(0, 0, 3)];

		// WHEN they're cut again
		const { items, dropped } = carryClips(before, [beat(0, 0, 1.5), beat(1, 1.5, 3)]);

		// THEN the new beats come back as they are
		expect(items).toEqual([beat(0, 0, 1.5), beat(1, 1.5, 3)]);
		expect(dropped).toEqual([]);
	});
});

describe("BeatClip", () => {
	it("should refuse a focus outside the clip and a start before it", () => {
		// GIVEN a clip as post.json records it
		const decode = Schema.decodeUnknownResult(BeatClip);

		// WHEN it's read with a focus past the right edge, or a negative start
		// THEN neither is valid, and the clip as recorded is
		expect(Result.isFailure(decode({ ...clip(), focus: { x: 1.5, y: 0.5 } }))).toBe(true);
		expect(Result.isFailure(decode({ ...clip(), from: -1 }))).toBe(true);
		expect(Result.isSuccess(decode(clip()))).toBe(true);
	});
});
