// The part of stats's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/stats.ts.

import { isDay } from "@shorts-studio/kernel";
import { Schema } from "effect";

/** Totals the platforms show: summed over platforms in a report. */
export const COUNTS = ["views", "likes", "comments", "shares", "saves", "follows"] as const;

/** Per-viewer numbers: compared only within one platform, never summed. */
export const RATES = ["avgWatchSec", "completedPct", "stayedPct"] as const;

export const METRICS = [...COUNTS, ...RATES] as const;

export const Metric = Schema.Literals(METRICS);

export type Metric = typeof Metric.Type;

export const Total = Schema.Int.check(
	Schema.isGreaterThanOrEqualTo(0, { message: "a whole number of 0 or more" }),
);

export const Percent = Schema.Finite.check(
	Schema.isBetween({ minimum: 0, maximum: 100 }, { message: "a percentage from 0 to 100" }),
);

/** The numbers one reading may hold, each optional: platforms don't all show every one. */
export const ReadingNumbers = {
	views: Schema.optionalKey(Total),
	likes: Schema.optionalKey(Total),
	comments: Schema.optionalKey(Total),
	shares: Schema.optionalKey(Total),
	saves: Schema.optionalKey(Total),
	/** Followers gained from the post. */
	follows: Schema.optionalKey(Total),
	/** Average watch time, in seconds. */
	avgWatchSec: Schema.optionalKey(
		Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0, { message: "seconds, 0 or more" })),
	),
	/** Who watched to the end: TikTok's "watched full video", YouTube's "average percentage viewed". */
	completedPct: Schema.optionalKey(Percent),
	/** Who didn't swipe away: YouTube's "viewed vs. swiped away", Instagram's 100 minus its skip rate. */
	stayedPct: Schema.optionalKey(Percent),
};

/** The day a reading was taken, YYYY-MM-DD, in the machine's time zone. */
export const ReadingDay = Schema.String.check(
	// The pattern also goes into the published JSON Schema; the filter refuses 2026-02-30.
	Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u, { message: "a day written YYYY-MM-DD" }),
	Schema.makeFilter((day) => (isDay(day) ? undefined : "a day that exists")),
);

export const hasNumber = (reading: Partial<Record<Metric, number>>): boolean =>
	METRICS.some((metric) => reading[metric] !== undefined);

export const Reading = Schema.Struct({ day: ReadingDay, ...ReadingNumbers }).check(
	Schema.makeFilter((reading) =>
		hasNumber(reading) ? undefined : "a reading needs at least one number",
	),
);

export type Reading = typeof Reading.Type;
