import { describe, expect, it } from "vitest";
import { voiceLevelOf } from "./ffmpeg-voice-level.ts";

/** What ffmpeg 9.0 prints: ebur128's summary, and a line per piece from ametadata. */
const printed = (lufs: string, rms: ReadonlyArray<string>) => ({
	stderr: `[Parsed_ebur128_2 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         ${lufs} LUFS\n    Threshold: -53.3 LUFS\n\n  Loudness range:\n    LRA:         2.2 LU\n`,
	stdout: rms
		.map((level, i) => `frame:${i}    pts:${i * 2400}\nlavfi.astats.Overall.RMS_level=${level}\n`)
		.join(""),
});

const times = (count: number, level: string): ReadonlyArray<string> =>
	Array.from({ length: count }, () => level);

describe("voiceLevelOf", () => {
	it("should take the background from the pauses, leaving out silence at either end", () => {
		// GIVEN speech with pauses at −62.3 dB, and digital silence before and after it
		const silence = times(40, "-inf");
		const speech = [...times(36, "-30.000000"), ...times(4, "-62.300000")];

		// WHEN what ffmpeg printed is read
		const level = voiceLevelOf(printed("-33.0", [...silence, ...speech, ...silence]));

		// THEN the background is the pauses', weighted as loudness is
		expect(level?.lufs).toBe(-33);
		expect(level?.backgroundLufs).toBeCloseTo(-60);
	});

	it.each([
		["the pauses are digital silence", [...times(30, "-30.0"), ...times(4, "-inf"), "-30.0"]],
		["it's too short to have pauses", times(12, "-30.0")],
		[
			"its pauses were cut out, so it only dips for an instant",
			Array.from({ length: 12 }, () => [...times(6, "-30.0"), "-42.0"]).flat(),
		],
		["nothing sounds at all", times(40, "-inf")],
	])("should find no background when %s", (_, rms) => {
		// GIVEN a recording like that
		// THEN there's no background to keep down
		expect(voiceLevelOf(printed("-33.0", rms))?.backgroundLufs).toBe(Number.NEGATIVE_INFINITY);
	});

	it("should hear how soft the voice is behind one loud knock", () => {
		// GIVEN a soft voice, and a knock that makes the whole recording read as loud enough
		const voice = [...times(60, "-47.3"), ...times(8, "-80.0")];
		const pieces = [...voice, "-3.0", ...voice];

		// WHEN what ffmpeg printed is read
		const level = voiceLevelOf(printed("-14.0", pieces));

		// THEN the level is the voice's, give or take 1
		expect(Math.abs((level?.lufs ?? 0) + 45)).toBeLessThan(1);
	});

	it.each([
		[
			"someone else speaks much louder for a third of it",
			[...times(60, "-42.0"), ...times(30, "-25.0")],
		],
		["a few words come in a long room's noise", [...times(90, "-50.0"), ...times(10, "-28.0")]],
	])("should keep the whole recording's loudness when %s", (_, rms) => {
		// GIVEN a recording whose loud part is speech, not a knock
		// THEN it counts
		expect(voiceLevelOf(printed("-27.0", rms))?.lufs).toBe(-27);
	});

	it.each(["-70.0", "-inf", "nan"])("should read %s LUFS as too faint to measure", (lufs) => {
		// GIVEN what ebur128 prints when nothing was loud enough to count
		// THEN there's no loudness, rather than a very low one
		expect(voiceLevelOf(printed(lufs, []))?.lufs).toBe(Number.NEGATIVE_INFINITY);
	});

	it("should give nothing when ffmpeg printed no loudness", () => {
		// GIVEN a file ffmpeg couldn't read
		// THEN there's no level
		expect(voiceLevelOf({ stdout: "", stderr: "a.m4a: Invalid data" })).toBeUndefined();
	});
});
