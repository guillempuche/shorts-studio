import { Schema, Struct } from "effect";
import { describe, expect, it } from "vitest";
import {
	type AttemptLine,
	attemptsOf,
	HistoryLine,
	keptIds,
	lastOffers,
	type OfferLine,
	offersOf,
	recordsBy,
	type VerdictLine,
} from "./attempts.ts";
import type { Post } from "./post.ts";

const attempt = (id: string, fields: Partial<AttemptLine> = {}): AttemptLine => ({
	type: "attempt",
	id,
	at: "2026-12-03T09:00:00.000Z",
	job: "image",
	beat: 3,
	source: "generated",
	provider: "fal",
	model: "flux-schnell",
	seed: 7,
	prompt: "a red door",
	usd: 0.003,
	file: `images/beat-03-${id}.jpg`,
	hash: `h-${id}`,
	inputHash: `i-${id}`,
	...fields,
});

const verdict = (
	id: string,
	kind: VerdictLine["verdict"],
	at = "2026-12-03T10:00:00.000Z",
): VerdictLine => ({ type: "verdict", at, attempt: id, verdict: kind });

const shown = (id: string, at = "2026-12-03T12:00:00.000Z"): OfferLine => ({
	type: "offer",
	at,
	attempt: id,
});

const post = (current: string | undefined, fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-03-doors",
	createdAt: "2026-12-03T09:00:00.000Z",
	revision: 1,
	beats: {
		inputHash: "b",
		items: [
			{
				index: 3,
				start: 0,
				end: 2,
				text: "one",
				prompt: "a red door",
				...(current === undefined
					? {}
					: {
							image: {
								file: `images/beat-03-${current}.jpg`,
								hash: `h-${current}`,
								inputHash: `i-${current}`,
								provider: "fal",
								model: "flux-schnell",
								seed: 7,
								source: "generated" as const,
								attempt: current,
							},
						}),
			},
		],
	},
	...fields,
});

const approved: Partial<Post> = {
	draft: { file: "draft.mp4", hash: "d1", inputHash: "x", rendererVersion: 1, durationSec: 2 },
	review: { decision: "approve", at: "2026-12-03T20:00:00.000Z", draftHash: "d1" },
};

describe("HistoryLine", () => {
	it("should read back an attempt, a verdict and an offer as they were written", () => {
		// GIVEN one line of each kind, as JSON
		const codec = Schema.fromJsonString(HistoryLine);
		const lines = [attempt("aaaaaaaaaaaa"), verdict("aaaaaaaaaaaa", "kept"), shown("aaaaaaaaaaaa")];

		// WHEN each is written and read again
		const read = lines.map((line) =>
			Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(line)),
		);

		// THEN they come back the same
		expect(read).toEqual(lines);
	});

	it("should refuse an attempt id that isn't twelve hex digits", () => {
		// GIVEN an attempt whose id was edited by hand
		const edited = { ...attempt("aaaaaaaaaaaa"), id: "beat-3" };

		// THEN it doesn't read as a history line
		expect(Schema.is(HistoryLine)(edited)).toBe(false);
	});
});

describe("attemptsOf", () => {
	it("should count a line repeated by a merge once", () => {
		// GIVEN two attempts, one written twice by a line-by-line merge
		const lines = [attempt("aaaaaaaaaaaa"), attempt("bbbbbbbbbbbb"), attempt("aaaaaaaaaaaa")];

		// THEN each attempt is listed once, in the order first written
		expect(attemptsOf(lines).map((a) => a.id)).toEqual(["aaaaaaaaaaaa", "bbbbbbbbbbbb"]);
	});

	it.each(["voice", "music"] as const)(
		"should give the latest take of a %s made again, in the place of its first",
		(job) => {
			// GIVEN a track made at 9:00 and again at 11:00, with another between, their lines merged
			// from two computers out of order
			const take = (hour: string) =>
				attempt("aaaaaaaaaaaa", { job, at: `2026-12-03T${hour}:00:00.000Z`, file: `${hour}.m4a` });
			const lines = [take("11"), attempt("bbbbbbbbbbbb", { job }), take("09")];

			// THEN it's listed once, first, with the file of 11:00
			expect(attemptsOf(lines).map((a) => [a.id, a.file])).toEqual([
				["aaaaaaaaaaaa", "11.m4a"],
				["bbbbbbbbbbbb", "images/beat-03-bbbbbbbbbbbb.jpg"],
			]);
			// AND the same when the later one was written last
			expect(attemptsOf([...lines].reverse()).find((a) => a.id === "aaaaaaaaaaaa")?.file).toBe(
				"11.m4a",
			);
		},
	);
});

describe("lastOffers", () => {
	const look = (id: string, fields: Partial<AttemptLine> = {}) =>
		attempt(id, { beat: 0, world: "daylight", offered: true, ...fields });
	const daylight = (lines: ReadonlyArray<HistoryLine>) => lastOffers(lines).get("daylight")?.id;

	it("should give the look last shown, not the last drawn", () => {
		// GIVEN looks a and b shown in daylight, then a shown again
		const lines = [
			look("aaaaaaaaaaaa"),
			shown("aaaaaaaaaaaa", "2026-12-03T10:00:00.000Z"),
			look("bbbbbbbbbbbb"),
			shown("bbbbbbbbbbbb", "2026-12-03T11:00:00.000Z"),
			shown("aaaaaaaaaaaa", "2026-12-03T12:00:00.000Z"),
		];

		// THEN daylight's look is a
		expect(daylight(lines)).toBe("aaaaaaaaaaaa");
	});

	it("should leave out a look fetched later and never shown", () => {
		// GIVEN look a shown, then look b fetched by a run that showed other worlds
		const lines = [look("aaaaaaaaaaaa"), shown("aaaaaaaaaaaa"), look("bbbbbbbbbbbb")];

		// THEN daylight's look is still a
		expect(daylight(lines)).toBe("aaaaaaaaaaaa");
	});

	it("should follow the time a look was shown, whatever the order of merged lines", () => {
		// GIVEN two machines' lines merged, the later showing first
		const lines = [
			look("aaaaaaaaaaaa"),
			look("bbbbbbbbbbbb"),
			shown("bbbbbbbbbbbb", "2026-12-03T12:00:00.000Z"),
			shown("aaaaaaaaaaaa", "2026-12-03T10:00:00.000Z"),
		];

		// THEN the later one wins
		expect(daylight(lines)).toBe("bbbbbbbbbbbb");
	});

	it("should give the last look drawn in a history that records no showing", () => {
		// GIVEN looks offered by an earlier version, and an ordinary attempt
		const lines = [
			look("aaaaaaaaaaaa"),
			look("bbbbbbbbbbbb"),
			attempt("cccccccccccc", { beat: 0, world: "daylight" }),
			look("dddddddddddd", { world: "dream" }),
		];

		// THEN each world has its latest offer
		expect([...lastOffers(lines)].map(([world, { id }]) => [world, id])).toEqual([
			["daylight", "bbbbbbbbbbbb"],
			["dream", "dddddddddddd"],
		]);
	});

	it("should list worlds in the order they were shown, whichever command drew each look", () => {
		// GIVEN daylight drawn by image generate and dream by an offer, shown in that order
		const lines = [
			attempt("aaaaaaaaaaaa", { beat: 0, world: "daylight" }),
			look("bbbbbbbbbbbb", { world: "dream" }),
			shown("aaaaaaaaaaaa"),
			shown("bbbbbbbbbbbb"),
		];

		// THEN daylight comes first, though only dream was drawn as an offer
		expect([...lastOffers(lines).keys()]).toEqual(["daylight", "dream"]);
	});

	it("should skip a showing whose attempt isn't in the history", () => {
		// GIVEN a showing whose attempt's line was removed by hand
		const lines = [look("aaaaaaaaaaaa"), shown("bbbbbbbbbbbb")];

		// THEN the look that's there counts
		expect(daylight(lines)).toBe("aaaaaaaaaaaa");
	});
});

describe("offersOf", () => {
	it.each([
		["flagged", { flagged: true as const }],
		["drawn from an earlier prompt", { prompt: "a blue door" }],
	])("should offer no older look in place of one %s", (_, fields) => {
		// GIVEN a good look in daylight, then one that can't be picked, shown last
		const lines = [
			attempt("aaaaaaaaaaaa", { world: "daylight", offered: true }),
			shown("aaaaaaaaaaaa", "2026-12-03T10:00:00.000Z"),
			attempt("bbbbbbbbbbbb", { world: "daylight", offered: true, ...fields }),
			shown("bbbbbbbbbbbb", "2026-12-03T11:00:00.000Z"),
		];

		// THEN daylight has no look to pick
		expect(offersOf(lines, "a red door")).toEqual([]);
	});
});

describe("keptIds", () => {
	it("should keep a picked attempt, even after it was replaced", () => {
		// GIVEN attempt a picked, then attempt b made current
		const lines = [
			attempt("aaaaaaaaaaaa"),
			verdict("aaaaaaaaaaaa", "kept"),
			attempt("bbbbbbbbbbbb"),
		];

		// THEN a is kept and b, never judged on a post not approved, isn't
		expect([...keptIds(lines, post("bbbbbbbbbbbb"))]).toEqual(["aaaaaaaaaaaa"]);
	});

	it("should keep the current images of a post whose draft the user approved", () => {
		// GIVEN two attempts, b current, on a post whose draft the user approved
		const lines = [attempt("aaaaaaaaaaaa"), attempt("bbbbbbbbbbbb")];

		// THEN b is kept and a isn't
		expect([...keptIds(lines, post("bbbbbbbbbbbb", approved))]).toEqual(["bbbbbbbbbbbb"]);
	});

	it("should follow the latest verdict on an attempt", () => {
		// GIVEN an attempt picked, then rejected later, on an approved post where it's current
		const lines = [
			attempt("aaaaaaaaaaaa"),
			verdict("aaaaaaaaaaaa", "rejected", "2026-12-03T11:00:00.000Z"),
			verdict("aaaaaaaaaaaa", "kept", "2026-12-03T10:00:00.000Z"),
		];

		// THEN the later rejection wins, whatever the order the lines were merged in
		expect(keptIds(lines, post("aaaaaaaaaaaa", approved)).size).toBe(0);
	});
});

describe("recordsBy", () => {
	it("should count attempts, kept attempts and known costs per model", () => {
		// GIVEN a post with two schnell attempts and a dev attempt the user picked, and an older
		// image whose cost isn't known
		const lines = [
			attempt("aaaaaaaaaaaa"),
			attempt("bbbbbbbbbbbb"),
			attempt("cccccccccccc", { model: "flux-dev", usd: 0.025, tried: true }),
			verdict("cccccccccccc", "kept"),
			Struct.omit(attempt("dddddddddddd", { before: true }), ["usd"]),
		];

		// WHEN the report reads it
		const records = recordsBy("model", [{ post: post("cccccccccccc"), lines }]);

		// THEN each model has its own counts
		expect(records).toEqual([
			{ job: "image", model: "flux-dev", attempts: 1, kept: 1, spentUsd: 0.025, unknownCost: 0 },
			{
				job: "image",
				model: "flux-schnell",
				attempts: 3,
				kept: 0,
				spentUsd: 0.006,
				unknownCost: 1,
			},
		]);
	});

	it("should count an attempt once, however often it was offered", () => {
		// GIVEN an ordinary attempt shown twice as a look, then picked
		const lines = [
			attempt("aaaaaaaaaaaa", { world: "daylight" }),
			shown("aaaaaaaaaaaa"),
			shown("aaaaaaaaaaaa"),
			verdict("aaaaaaaaaaaa", "kept"),
		];

		// WHEN the report reads it by world
		const records = recordsBy("world", [{ post: post("aaaaaaaaaaaa"), lines }]);

		// THEN it's one attempt, kept, at what it cost
		expect(records).toEqual([
			{ job: "image", world: "daylight", attempts: 1, kept: 1, spentUsd: 0.003, unknownCost: 0 },
		]);
	});

	it("should count images billed by the user's own plan apart from unknown costs", () => {
		// GIVEN two Midjourney downloads, billed by the user's plan with no price each, one picked
		const lines = [
			Struct.omit(attempt("aaaaaaaaaaaa", { model: "midjourney-v9", billed: "subscription" }), [
				"usd",
			]),
			Struct.omit(attempt("bbbbbbbbbbbb", { model: "midjourney-v9", billed: "subscription" }), [
				"usd",
			]),
			verdict("bbbbbbbbbbbb", "kept"),
		];

		// WHEN the report reads it
		const records = recordsBy("model", [{ post: post("bbbbbbbbbbbb"), lines }]);

		// THEN the row counts them as billed by the plan, not as unknown costs
		expect(records).toEqual([
			{
				job: "image",
				model: "midjourney-v9",
				attempts: 2,
				kept: 1,
				spentUsd: 0,
				unknownCost: 0,
				billedByPlan: 2,
			},
		]);
	});

	it("should count only an experiment's attempts when one is named", () => {
		// GIVEN two attempts, one tagged with an experiment
		const lines = [
			attempt("aaaaaaaaaaaa", { experiment: "doors" }),
			attempt("bbbbbbbbbbbb", { model: "flux-dev" }),
		];

		// WHEN the report is asked for that experiment
		const records = recordsBy("model", [{ post: post(undefined), lines }], "doors");

		// THEN only the tagged attempt counts
		expect(records.map((r) => [r.model, r.attempts])).toEqual([["flux-schnell", 1]]);
	});
});
