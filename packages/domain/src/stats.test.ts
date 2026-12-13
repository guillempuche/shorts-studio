import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Reading } from "./manifest/stats.ts";
import { Post } from "./post.ts";
import { latestReading, withReading } from "./stats.ts";

const decodeReading = Schema.decodeUnknownResult(Reading);
const decodeExactPost = Schema.decodeUnknownResult(Post, { onExcessProperty: "error" });

const published = (entry: Record<string, unknown>) => ({
	manifestVersion: 1,
	slug: "2026-12-06-stats",
	createdAt: "2026-12-06T09:00:00.000Z",
	revision: 3,
	published: [
		{
			platform: "instagram",
			url: "https://instagram.com/p/x",
			at: "2026-12-06T18:00:00Z",
			...entry,
		},
	],
});

describe("Reading", () => {
	it("should take any of the numbers on a day", () => {
		// GIVEN a reading with views and both percentages
		const reading = { day: "2026-12-07", views: 1200, completedPct: 31.5, stayedPct: 72 };

		// WHEN it's decoded
		const result = decodeReading(reading);

		// THEN it holds as given
		expect(Result.getOrThrow(result)).toEqual(reading);
	});

	it("should refuse a reading with no number, a negative count, a fraction of a view, a percentage over 100 or a day that does not exist", () => {
		// GIVEN readings out of bounds
		const bad = [
			{ day: "2026-12-07" },
			{ day: "2026-12-07", likes: -1 },
			{ day: "2026-12-07", views: 10.5 },
			{ day: "2026-12-07", completedPct: 140 },
			{ day: "7 December", views: 10 },
			{ day: "2026-02-30", views: 10 },
		];

		// WHEN each is decoded
		const results = bad.map((reading) => Result.isFailure(decodeReading(reading)));

		// THEN every one fails
		expect(results).toEqual([true, true, true, true, true, true]);
	});
});

describe("withReading", () => {
	it("should keep one reading per day, oldest first", () => {
		// GIVEN readings on two days
		const readings = [
			{ day: "2026-12-14", views: 900 },
			{ day: "2026-12-07", views: 300 },
		];

		// WHEN the first day is read again, then a third day
		const again = withReading(readings, { day: "2026-12-07", views: 350 });
		const third = withReading(again, { day: "2026-12-10", views: 600 });

		// THEN the same day is replaced, and the days are in order
		expect(third).toEqual([
			{ day: "2026-12-07", views: 350 },
			{ day: "2026-12-10", views: 600 },
			{ day: "2026-12-14", views: 900 },
		]);
	});
});

describe("latestReading", () => {
	it("should give the latest day's reading, whatever the order, and none for no readings", () => {
		// GIVEN readings a hand edit left out of order
		const readings = [
			{ day: "2026-12-14", views: 900 },
			{ day: "2026-12-07", views: 300 },
		];

		// WHEN the latest is taken of them, and of no readings
		const latest = latestReading(readings);
		const none = latestReading([]);

		// THEN the latest is 14 December's, and an empty list has none
		expect(latest).toEqual({ day: "2026-12-14", views: 900 });
		expect(none).toBeUndefined();
	});
});

describe("a published entry's stats", () => {
	it("should decode a post.json from before stats were kept, and one with them, with no unknown keys", () => {
		// GIVEN a post published before stats, and one with a reading
		const before = published({});
		const after = published({ stats: [{ day: "2026-12-07", views: 1200, saves: 40 }] });

		// WHEN each is decoded as strictly as readPost does first
		const results = [before, after].map((post) => Result.isSuccess(decodeExactPost(post)));

		// THEN both decode
		expect(results).toEqual([true, true]);
	});
});
