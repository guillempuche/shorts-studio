// How a published post did on one platform, as the user read it in the platform's insights on a
// given day (`post stats`). Typed in by the user or an agent: shorts-studio calls no platform.
//
// A platform keeps one reading per day, so the same post can be read again a week later and the
// report can say how old its numbers are.

import { Schema } from "effect";
import { isDay } from "./day.ts";

/** Totals the platforms show: summed over platforms in a report. */
export const COUNTS = ["views", "likes", "comments", "shares", "saves", "follows"] as const;
export type Count = (typeof COUNTS)[number];

/** Per-viewer numbers: compared only within one platform, never summed. */
export const RATES = ["avgWatchSec", "completedPct", "stayedPct"] as const;
export type Rate = (typeof RATES)[number];

export const METRICS = [...COUNTS, ...RATES] as const;
export const Metric = Schema.Literals(METRICS);
export type Metric = typeof Metric.Type;

export const isRate = (metric: Metric): metric is Rate =>
	(RATES as ReadonlyArray<string>).includes(metric);

/** Each metric's name in a CSV column, after the platform: `instagram_avg_watch_sec`. */
export const METRIC_COLUMN: Readonly<Record<Metric, string>> = {
	views: "views",
	likes: "likes",
	comments: "comments",
	shares: "shares",
	saves: "saves",
	follows: "follows",
	avgWatchSec: "avg_watch_sec",
	completedPct: "completed_pct",
	stayedPct: "stayed_pct",
};

const Total = Schema.Int.check(
	Schema.isGreaterThanOrEqualTo(0, { message: "a whole number of 0 or more" }),
);
const Percent = Schema.Finite.check(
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

const hasNumber = (reading: Partial<Record<Metric, number>>): boolean =>
	METRICS.some((metric) => reading[metric] !== undefined);

export const Reading = Schema.Struct({ day: ReadingDay, ...ReadingNumbers }).check(
	Schema.makeFilter((reading) =>
		hasNumber(reading) ? undefined : "a reading needs at least one number",
	),
);
export type Reading = typeof Reading.Type;

/** `readings` with `reading` in place of any taken the same day, oldest first. */
export const withReading = (
	readings: ReadonlyArray<Reading>,
	reading: Reading,
): ReadonlyArray<Reading> =>
	[...readings.filter((other) => other.day !== reading.day), reading].sort((a, b) =>
		a.day.localeCompare(b.day),
	);

/** The most recent reading. Days compare as text; a hand edit may have left them out of order. */
export const latestReading = (readings: ReadonlyArray<Reading>): Reading | undefined =>
	readings.reduce<Reading | undefined>(
		(latest, reading) => (latest === undefined || reading.day > latest.day ? reading : latest),
		undefined,
	);
