// Days and months in the machine's time zone, not UTC: a call made at 00:30 counts toward the
// new day's cap, and a post made then is dated that day.

import { isDay } from "@shorts-studio/domain/day";
import { fail } from "@shorts-studio/domain/errors";
import { DateTime, Duration, Effect } from "effect";
import type { RunContext } from "./run-context.ts";

/**
 * The local calendar around one instant. A command reads the clock once and takes everything
 * from it, so a day and its total can't come from either side of midnight.
 */
export interface LocalDays {
	/** The instant itself, as the ledger and post.json write it. */
	readonly at: string;
	/** YYYY-MM-DD. */
	readonly today: string;
	/** YYYY-MM. */
	readonly month: string;
	/**
	 * Where today and this month start, written like `at`. Those strings sort in time order, so a
	 * ledger line is from today when its `at` is at least `startOfToday`: no date maths per line.
	 */
	readonly startOfToday: string;
	readonly startOfMonth: string;
}

const instant = (at: DateTime.DateTime): string => DateTime.toDateUtc(at).toISOString();

export const localDays = (timeZone: DateTime.TimeZone, now: Date): LocalDays => {
	const zoned = DateTime.makeZonedUnsafe(now, { timeZone });
	const today = DateTime.formatIsoDate(zoned);
	return {
		at: now.toISOString(),
		today,
		month: today.slice(0, 7),
		// On a day whose midnight doesn't exist (summer time starting at 00:00), the day starts at
		// its first real instant; on one with two midnights, at the first.
		startOfToday: instant(DateTime.startOf(zoned, "day")),
		startOfMonth: instant(DateTime.startOf(zoned, "month")),
	};
};

/** Whole days from one YYYY-MM-DD date to a later one. */
export const daysBetween = (from: string, to: string): number =>
	Math.round(
		Duration.toDays(
			DateTime.distance(
				DateTime.makeUnsafe(`${from}T00:00:00Z`),
				DateTime.makeUnsafe(`${to}T00:00:00Z`),
			),
		),
	);

export { isDay } from "@shorts-studio/domain/day";

/** The local calendar now, from one reading of the clock. */
export const daysNow = (ctx: RunContext): LocalDays => localDays(ctx.timeZone, ctx.now());

/** The local day an instant written in post.json (`at`) falls on; none when a hand edit broke it. */
export const localDayOf = (ctx: RunContext, at: string): string | undefined => {
	const instant = new Date(at);
	return Number.isNaN(instant.getTime()) ? undefined : localDays(ctx.timeZone, instant).today;
};

/** A `--<flag>` given as `today` or YYYY-MM-DD, as that date; anything else is a usage error. */
export const dayFlag = (ctx: RunContext, flag: string, day: string | undefined) => {
	const date = day === "today" ? daysNow(ctx).today : day;
	return date === undefined || isDay(date)
		? Effect.succeed(date)
		: Effect.fail(
				fail(
					"usage",
					`--${flag} "${day}" isn't a day that exists.`,
					"Use today or a date written YYYY-MM-DD.",
				),
			);
};
