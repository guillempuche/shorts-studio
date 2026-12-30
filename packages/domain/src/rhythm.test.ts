import { FRAME } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import { beatsOnRhythm } from "./rhythm.ts";

/** Beat times every `period` seconds from `from`, leaving out those `missing`. */
const beatTimes = (
	from: number,
	period: number,
	until: number,
	missing: ReadonlyArray<number> = [],
) =>
	Array.from(
		{ length: Math.floor((until - from) / period) + 1 },
		(_, i) => from + i * period,
	).filter((_, i) => !missing.includes(i));

describe("beatsOnRhythm", () => {
	it("should cut 120 BPM music every 4 beats, on whole frames at or before each beat", () => {
		// GIVEN 8 s of music at 120 BPM, its beats found from 0.004 s on
		const times = beatTimes(0.004, 0.5, 8);

		// WHEN beats are cut on it
		const beats = beatsOnRhythm(times, 8) ?? [];

		// THEN every image lasts 2 s, from 0 to the end
		expect(beats.map((b) => [b.start, b.end])).toEqual([
			[0, 2],
			[2, 4],
			[4, 6],
			[6, 8],
		]);
		// AND each cut sits on a whole frame
		for (const beat of beats) expect(Number.isInteger(beat.start * FRAME.fps)).toBe(true);
	});

	it("should keep the grid when the detector misses beats, as aubio does", () => {
		// GIVEN the same music with the beats at 3.0 s and 7.0 s missed
		const times = beatTimes(0, 0.5, 8, [6, 14]);

		// WHEN beats are cut on it
		const beats = beatsOnRhythm(times, 8) ?? [];

		// THEN the cuts still fall every 2 s
		expect(beats.map((b) => b.start)).toEqual([0, 2, 4, 6]);
	});

	it("should join a last beat too short to read to the one before it", () => {
		// GIVEN 9 s of music at 120 BPM, which leaves 1 s after the last cut
		const beats = beatsOnRhythm(beatTimes(0, 0.5, 9), 9) ?? [];

		// THEN the last beat runs from 6 s to the end
		expect(beats.at(-1)).toMatchObject({ start: 6, end: 9 });
	});

	it("should cut fast music every 8 beats", () => {
		// GIVEN music at 240 BPM (a beat every 0.25 s)
		const beats = beatsOnRhythm(beatTimes(0, 0.25, 8), 8) ?? [];

		// THEN each image lasts 8 beats, 2 s
		expect(beats.map((b) => b.end - b.start)).toEqual([2, 2, 2, 2]);
	});

	it("should give up on beats that show no steady tempo", () => {
		// GIVEN too few beats, and beats far apart
		// WHEN beats are cut on them
		// THEN there's no rhythm to cut on
		expect(beatsOnRhythm([0, 0.5, 1], 8)).toBeUndefined();
		expect(beatsOnRhythm([0, 2, 4, 6, 8], 8)).toBeUndefined();
	});
});
