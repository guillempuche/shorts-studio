// How a published post did on one platform, as the user read it in the platform's insights on a
// given day (`post stats`). Typed in by the user or an agent: shorts-studio calls no platform.
//
// A platform keeps one reading per day, so the same post can be read again a week later and the
// report can say how old its numbers are.

import { type COUNTS, type Metric, RATES, type Reading } from "@shorts-studio/manifest";

export type Count = (typeof COUNTS)[number];
export type Rate = (typeof RATES)[number];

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
