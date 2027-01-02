import type { Context } from "@shorts-studio/manifest";
import { readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { DateTime, Effect } from "effect";
import { describe, expect, it } from "vitest";
import { run, runFailure } from "../test/fakes.ts";
import { handEdit, seedPost } from "../test/posts.ts";
import { postPublish } from "./post-publish.ts";
import { postStats } from "./post-stats.ts";

const SLUG = "2026-11-01-stats";
const MODE = { dryRun: false, confirmed: true } as const;

/** Published on Instagram on 1 November; the test clock reads 4 November. */
const PUBLISHED = {
	published: [
		{
			platform: "instagram" as const,
			url: "https://instagram.com/p/x",
			at: "2026-11-01T18:00:00.000Z",
		},
	],
};

const NO_NUMBERS = {
	what: undefined,
	readOn: undefined,
	views: undefined,
	likes: undefined,
	comments: undefined,
	shares: undefined,
	saves: undefined,
	follows: undefined,
	avgWatchSec: undefined,
	completedPct: undefined,
	stayedPct: undefined,
} as const;

type StatsInput = Parameters<typeof postStats.run>[0];

const stats = (ctx: Context, fields: Partial<StatsInput>) =>
	postStats.run({ ...NO_NUMBERS, post: SLUG, platform: "instagram", ...fields }, ctx, MODE);

const instagramStats = async (ctx: Context) =>
	(await Effect.runPromise(readPost(ctx, SLUG))).published?.find(
		(entry) => entry.platform === "instagram",
	)?.stats;

describe("post stats", () => {
	it("should keep a reading per day, the same day replaced, other days kept", async () => {
		// GIVEN a post published on Instagram
		const ctx = testContext();
		await seedPost(ctx, SLUG, PUBLISHED);

		// WHEN numbers are recorded on 2 November, twice today, then read back
		await run(stats(ctx, { readOn: "2026-11-02", views: 300 }));
		await run(stats(ctx, { views: 900, completedPct: 30 }));
		const result = await run(stats(ctx, { readOn: "today", views: 950, saves: 12 }));

		// THEN both days are kept, today's being the last one recorded
		expect(await instagramStats(ctx)).toEqual([
			{ day: "2026-11-02", views: 300 },
			{ day: "2026-11-04", views: 950, saves: 12 },
		]);
		expect(result.readings).toBe(2);
		expect(result.reading).toEqual({ day: "2026-11-04", views: 950, saves: 12 });
	});

	it("should refuse a platform the post isn't published on, naming the ones it is, and record nothing", async () => {
		// GIVEN a post published only on Instagram
		const ctx = testContext();
		await seedPost(ctx, SLUG, PUBLISHED);

		// WHEN TikTok's numbers are recorded
		const error = await runFailure(stats(ctx, { platform: "tiktok", views: 10 }));

		// THEN it fails with conflict naming instagram, with the publish step, and nothing changed
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("instagram");
		expect(error.nextSteps?.map((step) => step.tool)).toEqual(["post_publish"]);
		expect(await instagramStats(ctx)).toBeUndefined();
	});

	it("should refuse a post published nowhere, pointing at post publish", async () => {
		// GIVEN a post not published yet
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN numbers are recorded
		const error = await runFailure(stats(ctx, { views: 10 }));

		// THEN it fails with conflict and the step to record where it went up
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("isn't published anywhere");
		expect(error.fix).toContain("post publish");
	});

	it.each([
		["no number", {}, "--views"],
		["a negative count", { likes: -3 }, "0 or more"],
		["a percentage over 100", { completedPct: 140 }, "from 0 to 100"],
		["a day before it was published", { readOn: "2026-10-31", views: 1 }, "2026-11-01"],
		["a day after today", { readOn: "2026-11-05", views: 1 }, "after today"],
		["a day that doesn't exist", { readOn: "2026-02-30", views: 1 }, "YYYY-MM-DD"],
	] as const)("should refuse %s with usage, recording nothing", async (_, fields, named) => {
		// GIVEN a post published on Instagram
		const ctx = testContext();
		await seedPost(ctx, SLUG, PUBLISHED);

		// WHEN numbers out of bounds are recorded
		const error = await runFailure(stats(ctx, fields));

		// THEN it fails with usage, saying what's allowed, and nothing is recorded
		expect(error.code).toBe("usage");
		expect(`${error.message} ${error.fix}`).toContain(named);
		expect(await instagramStats(ctx)).toBeUndefined();
	});

	it("should name every number out of bounds at once", async () => {
		// GIVEN a post published on Instagram
		const ctx = testContext();
		await seedPost(ctx, SLUG, PUBLISHED);

		// WHEN a negative count and a percentage over 100 are recorded together
		const error = await runFailure(stats(ctx, { likes: -3, stayedPct: 120 }));

		// THEN the usage error names both, each in plain words
		expect(error.code).toBe("usage");
		expect(error.message).toContain("a whole number of 0 or more");
		expect(error.message).toContain("likes");
		expect(error.message).toContain("a percentage from 0 to 100");
		expect(error.message).toContain("stayedPct");
	});

	it("should record numbers for an archived post", async () => {
		// GIVEN a post published, then archived
		const ctx = testContext();
		await seedPost(ctx, SLUG, { ...PUBLISHED, archivedAt: "2026-11-02T08:00:00.000Z" });

		// WHEN its numbers are recorded
		await run(stats(ctx, { views: 500 }));

		// THEN they are kept
		expect(await instagramStats(ctx)).toEqual([{ day: "2026-11-04", views: 500 }]);
	});

	it("should refuse a post whose post.json has a key no field takes", async () => {
		// GIVEN a published post with a hand-added key
		const ctx = testContext();
		await seedPost(ctx, SLUG, PUBLISHED);
		handEdit(ctx, SLUG, (json) => ({ ...json, viewz: 3 }));

		// WHEN its numbers are recorded
		const error = await runFailure(stats(ctx, { views: 500 }));

		// THEN it fails, since the write would drop the key
		expect(error.code).toBe("failed");
		expect(error.message).toContain("viewz");
	});

	it("should date today in the machine's time zone", async () => {
		// GIVEN a machine in Madrid at 23:30 UTC on 4 November, already 5 November there
		const ctx = testContext({
			now: () => new Date("2026-11-04T23:30:00Z"),
			timeZone: DateTime.zoneMakeNamedUnsafe("Europe/Madrid"),
		});
		await seedPost(ctx, SLUG, PUBLISHED);

		// WHEN numbers are recorded for today
		const result = await run(stats(ctx, { views: 10 }));

		// THEN they're read on 5 November
		expect(result.reading.day).toBe("2026-11-05");
	});
});

describe("post publish again", () => {
	it("should keep the platform's first publish time and its readings", async () => {
		// GIVEN a post on Instagram with a reading, and no parts made by AI
		const ctx = testContext();
		await seedPost(ctx, SLUG, PUBLISHED);
		await run(stats(ctx, { views: 300 }));

		// WHEN Instagram is recorded again with a corrected URL
		await run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://instagram.com/p/y",
					aiLabel: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN the URL changes, and its time and readings stay
		const entry = (await Effect.runPromise(readPost(ctx, SLUG))).published?.[0];
		expect(entry).toEqual({
			platform: "instagram",
			url: "https://instagram.com/p/y",
			at: "2026-11-01T18:00:00.000Z",
			stats: [{ day: "2026-11-04", views: 300 }],
		});
	});
});
