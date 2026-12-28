import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
	type BeatToMatch,
	closestBeat,
	downloadNameOf,
	ExportRecord,
	exportedLineOf,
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
	{ beat: 2, prompt: LIGHTHOUSE, lines: [`${LIGHTHOUSE}. Style: soft film grain.`], earlier: [] },
	{ beat: 3, prompt: KITCHEN, lines: [`${KITCHEN}. Style: soft film grain.`], earlier: [] },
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

	it.each([JOB, `${JOB.toUpperCase()} (1)`, `photo_${JOB}`, `photo-${JOB}`, `_${JOB}_0`])(
		"should not take %s for a Midjourney download",
		(base) => {
			// GIVEN a name with a UUID, as phones and apps give photos, but no display name and prompt
			// WHEN it is read
			// THEN it isn't a Midjourney download's
			expect(downloadNameOf(base)).toBeUndefined();
		},
	);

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
			{ beat: 2, prompt: "A lighthouse at dusk on a rocky coast, waves", lines: [], earlier: [] },
		];
		const written = writtenPromptOf(`${LIGHTHOUSE} hard --v 9`);

		// WHEN it is matched
		// THEN it isn't beat 2's, since the prompt goes on mid-sentence
		expect(matchDownload({ written }, shorter)).toEqual({ kind: "none" });
	});

	it("should not match a short prompt by its start", () => {
		// GIVEN a beat whose prompt is "Rain." and a download about rain on a window
		const short = [{ beat: 0, prompt: "Rain.", lines: [], earlier: [] }];
		const written = writtenPromptOf("Rain. on a window at night --v 9");

		// WHEN it is matched
		// THEN nothing matches: a short prompt needs its whole line
		expect(matchDownload({ written }, short)).toEqual({ kind: "none" });
	});

	it("should let the longest prompt win when one starts another", () => {
		// GIVEN beats whose prompts are a start and its longer version
		const nested = [
			{ beat: 0, prompt: "A lighthouse at dusk on a rocky coast", lines: [], earlier: [] },
			{ beat: 1, prompt: LIGHTHOUSE, lines: [], earlier: [] },
		];
		const written = writtenPromptOf(`${LIGHTHOUSE}. --v 9`);

		// WHEN it is matched
		// THEN the longer one takes it
		expect(matchDownload({ written }, nested)).toEqual({ kind: "beat", beat: 1, by: "prompt" });
	});

	it("should call a download from an earlier prompt stale", () => {
		// GIVEN beat 2 whose prompt was "A lighthouse at night ..." when the download was made
		const old = "A lighthouse at night on a rocky coast, under a full moon";
		const changed: ReadonlyArray<BeatToMatch> = [
			{ beat: 2, prompt: LIGHTHOUSE, lines: [], earlier: [{ prompt: old }] },
		];
		const written = writtenPromptOf(`${old}. --v 9`);

		// WHEN it is matched
		// THEN it reads as stale for beat 2
		expect(matchDownload({ written }, changed)).toEqual({ kind: "stale", beat: 2 });
	});

	it("should call a download stale when the beat's prompt lost its last sentence since", () => {
		// GIVEN beat 2's prompt was the lighthouse and a boat, and is only the lighthouse now
		const old = `${LIGHTHOUSE}. A red boat passes.`;
		const shortened: ReadonlyArray<BeatToMatch> = [
			{ beat: 2, prompt: LIGHTHOUSE, lines: [`${LIGHTHOUSE}.`], earlier: [{ prompt: old }] },
		];

		// WHEN a download with the boat is matched
		const match = matchDownload({ written: writtenPromptOf(`${old} --v 9`) }, shortened);

		// THEN it is stale, though it starts with the prompt as it is now
		expect(match).toEqual({ kind: "stale", beat: 2 });
	});

	it("should follow a prompt moved to another beat, whatever style its old line had", () => {
		// GIVEN beats 2 and 3 swapped prompts after they were exported in a styled world
		const lineOf = (prompt: string) => `${prompt}. Style: soft film grain.`;
		const swapped: ReadonlyArray<BeatToMatch> = [
			{
				beat: 2,
				prompt: KITCHEN,
				lines: [],
				earlier: [{ prompt: LIGHTHOUSE, line: lineOf(LIGHTHOUSE) }],
			},
			{
				beat: 3,
				prompt: LIGHTHOUSE,
				lines: [],
				earlier: [{ prompt: KITCHEN, line: lineOf(KITCHEN) }],
			},
		];

		// WHEN a download made from beat 2's old line is matched
		const match = matchDownload({ written: writtenPromptOf(lineOf(LIGHTHOUSE)) }, swapped);

		// THEN it goes to beat 3, which has its prompt now
		expect(match).toEqual({ kind: "beat", beat: 3, by: "prompt" });
	});

	it.each([
		["short prompts by the prompt written into it", "A blue boat", "A red door", "written"],
		["short prompts by its name", "A blue boat on a lake", "A red door in snow", "named"],
		["long prompts by its name", LIGHTHOUSE, KITCHEN, "named"],
	])("should follow a prompt moved to another beat: %s", (_, first, second, by) => {
		// GIVEN beats 0 and 1 swapped prompts after they were exported in a styled world
		const lineOf = (prompt: string) => `${prompt}. Style: soft film grain.`;
		const had = (prompt: string) => [{ prompt, line: lineOf(prompt) }];
		const swapped: ReadonlyArray<BeatToMatch> = [
			{ beat: 0, prompt: second, lines: [], earlier: had(first) },
			{ beat: 1, prompt: first, lines: [], earlier: had(second) },
		];

		// WHEN a download made from beat 0's old line is matched
		const words = first.replace(/[^A-Za-z]+/gu, "_");
		const name = downloadNameOf(`someone_${words}_Style_soft_fi_${JOB}_0`);
		const download =
			by === "written" ? { written: writtenPromptOf(lineOf(first)) } : { ...(name && { name }) };

		// THEN it goes to beat 1, which has that prompt now
		expect(matchDownload(download, swapped)).toMatchObject({ kind: "beat", beat: 1 });
	});

	it.each([
		["as it was", "Rain. Style: ink wash, muted colours."],
		["with words added in Midjourney", "Rain. Style: ink wash, muted colours. At night."],
	])("should know a short earlier prompt by its line, %s", (_, written) => {
		// GIVEN beat 0, whose prompt was "Rain." when it was exported
		const changed: ReadonlyArray<BeatToMatch> = [
			{
				beat: 0,
				prompt: LIGHTHOUSE,
				lines: [],
				earlier: [{ prompt: "Rain.", line: "Rain. Style: ink wash, muted colours." }],
			},
		];

		// WHEN a download made from that line is matched
		// THEN it is stale for beat 0
		expect(matchDownload({ written: writtenPromptOf(`${written} --v 9`) }, changed)).toEqual({
			kind: "stale",
			beat: 0,
		});
	});

	it("should call a name that runs on into the beat's earlier line stale", () => {
		// GIVEN beat 0's prompt lost its second sentence, and a WebP saved without its prompt
		const shortened: ReadonlyArray<BeatToMatch> = [
			{
				beat: 0,
				prompt: "A red door in the rain",
				lines: ["A red door in the rain."],
				earlier: [
					{
						prompt: "A red door in the rain. A cat waits",
						line: "A red door in the rain. A cat waits.",
					},
				],
			},
		];
		const named = (stem: string) => {
			const name = downloadNameOf(`${stem}_${JOB}_0`);
			return matchDownload({ ...(name && { name }) }, shortened);
		};

		// WHEN its name goes on into the sentence that is gone
		// THEN it is stale for beat 0
		expect(named("someone_a_red_door_in_the_rain_a_cat_wai")).toEqual({ kind: "stale", beat: 0 });
		// AND a name cut before the two differ still goes to beat 0
		expect(named("someone_a_red_door_in_the_ra")).toEqual({ kind: "beat", beat: 0, by: "name" });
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
			{ beat: 2, prompt: "A lighthouse at dusk", lines: [], earlier: [] },
		];
		const name = downloadNameOf(`someone_a_lighthouse_at_dusk_over_a_stormy_sea_${JOB}_0`);

		// WHEN it is matched
		// THEN it isn't beat 2's
		expect(matchDownload({ ...(name && { name }) }, short)).toEqual({ kind: "none" });
	});

	it("should call a name that fits two beats ambiguous", () => {
		// GIVEN two beats that start alike and a name cut before they differ
		const alike = [
			{
				beat: 4,
				prompt: "Maria, an old woman with grey hair, at the market",
				lines: [],
				earlier: [],
			},
			{ beat: 5, prompt: "Maria, an old woman with grey hair, by the sea", lines: [], earlier: [] },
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

describe("ExportRecord", () => {
	const decoded = (beat: object) =>
		Schema.decodeUnknownResult(ExportRecord)({
			at: "t1",
			beats: [{ beat: 0, prompt: "a", text: "a.", ...beat }],
		})._tag;

	it("should read a record written before looks and pictures were kept", () => {
		// GIVEN a beat with only its prompt and line
		// WHEN the record is read
		// THEN it is one
		expect(decoded({})).toBe("Success");
	});

	it.each(["../../post.json", "beat-01/maria-1.jpg", "/etc/hosts", "my photo.jpg"])(
		"should not take %s for a picture an export copied",
		(name) => {
			// GIVEN a record edited by hand to name another file, which the next export would delete
			// WHEN it is read
			// THEN it isn't a record
			expect(decoded({ pictures: [{ file: "maria-1.jpg", hash: "h" }] })).toBe("Success");
			expect(decoded({ pictures: [{ file: name, hash: "h" }] })).toBe("Failure");
		},
	);
});

describe("exportedLineOf", () => {
	const record: ExportRecord = {
		at: "t2",
		beats: [{ beat: 0, prompt: "a", text: "a. Style: ink.", look: { style: "ink" } }],
		earlier: [{ beat: 0, prompt: "a", text: "a. Style: film.", look: { style: "film" } }],
	};

	it("should give the line a download was made from, else its beat's last one", () => {
		// GIVEN a beat exported in one style, then in another
		// WHEN the line of a download from each, and of one without its prompt, is looked up
		const styleOf = (written?: string) =>
			exportedLineOf(record, 0, written === undefined ? undefined : writtenPromptOf(written))?.look
				?.style;

		// THEN each is its own line's, and the last one stands for an unknown one
		expect(styleOf("a. Style: film. --v 9")).toBe("film");
		expect(styleOf("a. Style: ink. --v 9")).toBe("ink");
		expect(styleOf()).toBe("ink");
		// AND a beat never exported has none
		expect(exportedLineOf(record, 1, undefined)).toBeUndefined();
	});

	it("should give the beat's own line when another beat's reads the same", () => {
		// GIVEN beats 0 and 1 with one line, exported in different worlds
		const line = { prompt: "a", text: "a" };
		const alike: ExportRecord = {
			at: "t",
			beats: [
				{ beat: 0, ...line, look: { world: "film" } },
				{ beat: 1, ...line, look: { world: "ink" } },
			],
		};

		// WHEN the line of a download put on beat 1, or on beat 2, is looked up
		const worldOn = (beat: number) =>
			exportedLineOf(alike, beat, writtenPromptOf("a --v 9"))?.look?.world;

		// THEN beat 1's is its own, and beat 2, which has none, gets the first one that reads so
		expect(worldOn(1)).toBe("ink");
		expect(worldOn(2)).toBe("film");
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
