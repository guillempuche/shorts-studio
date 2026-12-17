import { describe, expect, it } from "vitest";
import {
	type BeatToMatch,
	closestBeat,
	downloadNameOf,
	isNineBySixteen,
	matchDownload,
	modelOf,
	nextRecord,
	pasteable,
	writtenPromptOf,
} from "./midjourney.ts";

const JOB = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const LIGHTHOUSE = "A lighthouse at dusk on a rocky coast, waves breaking";
const KITCHEN = "Grandma's kitchen at dawn, steam rising from a pot";

const beats: ReadonlyArray<BeatToMatch> = [
	{ beat: 2, prompt: LIGHTHOUSE, line: `${LIGHTHOUSE}. Style: soft film grain.`, earlier: [] },
	{ beat: 3, prompt: KITCHEN, line: `${KITCHEN}. Style: soft film grain.`, earlier: [] },
];

describe("pasteable", () => {
	it("should make one line with no parameters or weights hidden inside", () => {
		// GIVEN a prompt written over two lines, with a dash pair and a weight
		const prompt = "a red door -- open\nat night::2";

		// WHEN it is made pasteable
		// THEN it is one line, without `--` or `::`
		expect(pasteable(prompt)).toBe("a red door open at night 2");
	});
});

describe("downloadNameOf", () => {
	it.each([
		[`someone_a_lighthouse_at_dusk_${JOB}_2`, "someone_a_lighthouse_at_dusk", 2],
		[`some_one_a_lighthouse_${JOB}_0 (1)`, "some_one_a_lighthouse", 0],
		[`someone_a_lighthouse_${JOB}`, "someone_a_lighthouse", undefined],
		[`someone_a_lighthouse_${JOB.toUpperCase()}_3`, "someone_a_lighthouse", 3],
	])("should read %s", (base, stem, index) => {
		// GIVEN a download's name without its extension
		// WHEN it is read
		const name = downloadNameOf(base);

		// THEN its stem, job id and index come out, the id in lower case
		expect(name).toEqual({ stem, jobId: JOB, ...(index === undefined ? {} : { index }) });
	});

	it("should find nothing in a name with no job id", () => {
		// GIVEN a screenshot's name
		// WHEN it is read
		// THEN it isn't a Midjourney download's
		expect(downloadNameOf("Screenshot 2026-12-14 at 09.00.00")).toBeUndefined();
	});
});

describe("writtenPromptOf", () => {
	it("should take the prompt, model and job id from a Description", () => {
		// GIVEN the Description Midjourney writes
		const description = `${LIGHTHOUSE}. --no text --ar 9:16 --v 9 Job ID: ${JOB}`;

		// WHEN it is read
		const written = writtenPromptOf(description);

		// THEN the prompt stops before its parameters
		expect(written).toEqual({ prompt: `${LIGHTHOUSE}.`, jobId: JOB, model: "midjourney-v9" });
	});

	it("should name a Niji model, and the pinned version when none is named", () => {
		// GIVEN a prompt made with Niji, and one with no version
		// WHEN their models are read
		// THEN Niji is named as such, and the other falls back to the pinned version
		expect(modelOf(writtenPromptOf("a cat --niji 8"))).toBe("midjourney-niji-8");
		expect(modelOf(writtenPromptOf("a cat"))).toBe("midjourney-v9");
	});
});

describe("matchDownload", () => {
	it("should match a download by its whole exported line", () => {
		// GIVEN a download whose written prompt is beat 3's line
		const written = writtenPromptOf(
			`${KITCHEN}. Style: soft film grain. --ar 9:16 --v 9 Job ID: ${JOB}`,
		);

		// WHEN it is matched
		// THEN it goes to beat 3, by its line
		expect(matchDownload({ written }, beats)).toEqual({ kind: "beat", beat: 3, by: "line" });
	});

	it("should match by the beat's own prompt after the world's style changed", () => {
		// GIVEN a download made when the world's style was another
		const written = writtenPromptOf(`${LIGHTHOUSE}. Style: ink wash. --ar 9:16 --v 9`);

		// WHEN it is matched
		// THEN it still goes to beat 2, by its prompt
		expect(matchDownload({ written }, beats)).toEqual({ kind: "beat", beat: 2, by: "prompt" });
	});

	it("should fold accents, case and a leading image prompt link", () => {
		// GIVEN a download whose prompt starts with an attached picture's link, in other case and accents
		const written = writtenPromptOf(
			`https://s.mj.run/abc123 GRANDMA'S KÏTCHEN at dawn, steam rising from a pot. --v 9`,
		);

		// WHEN it is matched
		// THEN it goes to beat 3
		expect(matchDownload({ written }, beats)).toMatchObject({ kind: "beat", beat: 3 });
	});

	it("should not take a download whose prompt was shortened to the beat's after", () => {
		// GIVEN beat 2's prompt "...waves" and a download from the longer "...waves breaking hard"
		const shorter: ReadonlyArray<BeatToMatch> = [
			{ beat: 2, prompt: "A lighthouse at dusk on a rocky coast, waves", earlier: [] },
		];
		const written = writtenPromptOf(`${LIGHTHOUSE} hard --v 9`);

		// WHEN it is matched
		// THEN it isn't beat 2's, since the prompt goes on mid-sentence
		expect(matchDownload({ written }, shorter)).toEqual({ kind: "none" });
	});

	it("should not match a short prompt by its start", () => {
		// GIVEN a beat whose prompt is "Rain." and a download about rain on a window
		const short = [{ beat: 0, prompt: "Rain.", earlier: [] }];
		const written = writtenPromptOf("Rain. on a window at night --v 9");

		// WHEN it is matched
		// THEN nothing matches: a short prompt needs its whole line
		expect(matchDownload({ written }, short)).toEqual({ kind: "none" });
	});

	it("should let the longest prompt win when one starts another", () => {
		// GIVEN beats whose prompts are a start and its longer version
		const nested = [
			{ beat: 0, prompt: "A lighthouse at dusk on a rocky coast", earlier: [] },
			{ beat: 1, prompt: LIGHTHOUSE, earlier: [] },
		];
		const written = writtenPromptOf(`${LIGHTHOUSE}. --v 9`);

		// WHEN it is matched
		// THEN the longer one takes it
		expect(matchDownload({ written }, nested)).toEqual({ kind: "beat", beat: 1, by: "prompt" });
	});

	it("should call a download from an earlier prompt stale", () => {
		// GIVEN beat 2 whose prompt was "A lighthouse at night ..." when the download was made
		const old = "A lighthouse at night on a rocky coast, under a full moon";
		const changed: ReadonlyArray<BeatToMatch> = [{ beat: 2, prompt: LIGHTHOUSE, earlier: [old] }];
		const written = writtenPromptOf(`${old}. --v 9`);

		// WHEN it is matched
		// THEN it reads as stale for beat 2
		expect(matchDownload({ written }, changed)).toEqual({ kind: "stale", beat: 2 });
	});

	it("should match a download with no written prompt by its name, whatever the display name", () => {
		// GIVEN a WebP saved without metadata, from a user whose display name holds underscores
		const name = downloadNameOf(`some_one_grandma_s_kitchen_at_dawn_steam_r_${JOB}_1`);

		// WHEN it is matched
		// THEN it goes to beat 3, by name
		expect(matchDownload({ ...(name && { name }) }, beats)).toEqual({
			kind: "beat",
			beat: 3,
			by: "name",
		});
	});

	it("should not take a name that runs past the beat's prompt into another one", () => {
		// GIVEN beat 2 "A lighthouse at dusk", and a name from another post's longer prompt
		const short: ReadonlyArray<BeatToMatch> = [
			{ beat: 2, prompt: "A lighthouse at dusk", earlier: [] },
		];
		const name = downloadNameOf(`someone_a_lighthouse_at_dusk_over_a_stormy_sea_${JOB}_0`);

		// WHEN it is matched
		// THEN it isn't beat 2's
		expect(matchDownload({ ...(name && { name }) }, short)).toEqual({ kind: "none" });
	});

	it("should call a name that fits two beats ambiguous", () => {
		// GIVEN two beats that start alike and a name cut before they differ
		const alike = [
			{ beat: 4, prompt: "Maria, an old woman with grey hair, at the market", earlier: [] },
			{ beat: 5, prompt: "Maria, an old woman with grey hair, by the sea", earlier: [] },
		];
		const name = downloadNameOf(`someone_maria_an_old_woman_with_grey_hair_${JOB}_0`);

		// WHEN it is matched
		// THEN it is ambiguous between beats 4 and 5
		expect(matchDownload({ ...(name && { name }) }, alike)).toEqual({
			kind: "ambiguous",
			beats: [4, 5],
		});
	});

	it("should find the closest beat for a near-miss", () => {
		// GIVEN a download tweaked inside Midjourney
		const written = writtenPromptOf("Grandma's kitchen at night, a single candle --v 9");

		// WHEN it doesn't match
		// THEN beat 3 is still its closest
		expect(matchDownload({ written }, beats)).toEqual({ kind: "none" });
		expect(closestBeat({ written }, beats)).toBe(3);
	});
});

describe("nextRecord", () => {
	it("should keep a changed beat's old line as an earlier one", () => {
		// GIVEN an export with beat 2's old line
		const before = { at: "t1", beats: [{ beat: 2, prompt: "old", text: "old line" }] };

		// WHEN beat 2 is exported again with a new line
		const record = nextRecord(before, [{ beat: 2, prompt: "new", text: "new line" }], "t2");

		// THEN the new line is current and the old one is kept as earlier
		expect(record).toEqual({
			at: "t2",
			beats: [{ beat: 2, prompt: "new", text: "new line" }],
			earlier: [{ beat: 2, prompt: "old", text: "old line" }],
		});
	});

	it("should keep beats left out of this export", () => {
		// GIVEN an export of beats 0 and 1
		const before = {
			at: "t1",
			beats: [
				{ beat: 0, prompt: "a", text: "a" },
				{ beat: 1, prompt: "b", text: "b" },
			],
		};

		// WHEN only beat 1 is exported again, unchanged
		const record = nextRecord(before, [{ beat: 1, prompt: "b", text: "b" }], "t2");

		// THEN beat 0 keeps its line and nothing is earlier
		expect(record).toEqual({ at: "t2", beats: before.beats });
	});
});

describe("isNineBySixteen", () => {
	it.each([
		[816, 1456, true],
		[1344, 2400, true],
		[1024, 1024, false],
		[1080, 1440, false],
	])("should say whether %i×%i is 9:16", (width, height, expected) => {
		// GIVEN a picture's size
		// WHEN its ratio is checked
		// THEN it is 9:16 within 2%, or not
		expect(isNineBySixteen(width, height)).toBe(expected);
	});
});
