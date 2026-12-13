// `post stats`: records how a published post did on one platform, as the user read it in the
// platform's insights. The numbers are typed in, by the user or an agent; nothing is fetched.
//
// It works on archived posts too: the skill archives a post once it's up, and its numbers come
// days later. They describe the post rather than change it, so `post report` can compare posts.

import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { METRICS, type Metric, Reading } from "@shorts-studio/domain/manifest/stats";
import { Platform, type Post, type PublishedEntry } from "@shorts-studio/domain/post";
import { withReading } from "@shorts-studio/domain/stats";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { dayFlag, daysNow, localDayOf } from "../days.ts";
import { defineOperation, type InputOf, p } from "../operation.ts";
import { readPost, refuseUnknownKeys, updatePost } from "../post-store.ts";
import { agentStep } from "../steps.ts";
import { NextFields, nextOf } from "./post.ts";

const total = (what: string) =>
	p.optional(p.int(`${what}, as the platform shows it: a whole number of 0 or more`));
const percent = (what: string) => p.optional(p.number(`${what}: a percentage from 0 to 100`));

const statsParams = {
	post: p.string("Post slug"),
	platform: p.literals(Platform.literals, "The platform the numbers are from"),
	readOn: p.optional(
		p.string(
			"The day they were read: today (the default) or YYYY-MM-DD, not before it was published",
		),
	),
	views: total("Views"),
	likes: total("Likes"),
	comments: total("Comments"),
	shares: total("Shares"),
	saves: total("Saves"),
	follows: total("Followers gained from the post"),
	avgWatchSec: p.optional(p.number("Average watch time, in seconds: 0 or more")),
	completedPct: percent(
		`Who watched to the end (TikTok's "watched full video", YouTube's "average percentage viewed")`,
	),
	stayedPct: percent(
		`Who didn't swipe away (YouTube's "viewed vs. swiped away"; on Instagram, 100 minus its skip rate)`,
	),
};
type StatsInput = InputOf<typeof statsParams>;

/** The flags each number is given with, for messages. */
const FLAGS =
	"--views, --likes, --comments, --shares, --saves, --follows, --avg-watch-sec, --completed-pct or --stayed-pct";

/** The numbers given, without the ones left out. */
const numbersOf = (input: StatsInput): Partial<Record<Metric, number>> =>
	Object.fromEntries(
		METRICS.flatMap((metric) => (input[metric] === undefined ? [] : [[metric, input[metric]]])),
	);

const decodeReading = Schema.decodeUnknownEffect(Reading, {
	errors: "all",
	onExcessProperty: "error",
});

/** The reading the flags describe, its bounds checked by the `Reading` schema. */
const readingOf = (input: StatsInput, day: string): Effect.Effect<Reading, ShortsError> => {
	const numbers = numbersOf(input);
	if (Object.keys(numbers).length === 0) {
		return Effect.fail(
			fail(
				"usage",
				`No number was given for ${input.platform}, so nothing was recorded.`,
				`Pass at least one of ${FLAGS}.`,
			),
		);
	}
	return decodeReading({ day, ...numbers }).pipe(
		Effect.mapError((error) =>
			fail(
				"usage",
				`The numbers for ${input.platform} weren't recorded:\n${error.message}`,
				"Pass counts as whole numbers of 0 or more, watch time in seconds, and percentages from 0 to 100.",
			),
		),
	);
};

/** Why `post` can't take numbers for `platform`: it isn't published there. */
const notPublished = (post: Post, input: StatsInput): ShortsError => {
	const platforms = (post.published ?? []).map((entry) => entry.platform);
	const publish = agentStep("post_publish", {
		post: post.slug,
		platform: input.platform,
		url: "<url>",
	});
	return platforms.length === 0
		? fail(
				"conflict",
				`${post.slug} isn't published anywhere yet, so there are no numbers to record. Nothing was recorded.`,
				`Record where it went up first: ${publish.cli}`,
				[publish],
			)
		: fail(
				"conflict",
				`${post.slug} is published on ${platforms.join(", ")}, not ${input.platform}. Nothing was recorded.`,
				`Pass --platform ${platforms.join(" or ")}, or record ${input.platform} first: ${publish.cli}`,
				[publish],
			);
};

/** The platform's entry, or the conflict that says it isn't published there. */
const entryOn = (post: Post, input: StatsInput): Effect.Effect<PublishedEntry, ShortsError> => {
	const entry = (post.published ?? []).find((candidate) => candidate.platform === input.platform);
	return entry === undefined ? Effect.fail(notPublished(post, input)) : Effect.succeed(entry);
};

/** A reading's day lies between the day the platform got the post and today. */
const checkDay = (
	ctx: Context,
	entry: PublishedEntry,
	day: string,
): Effect.Effect<void, ShortsError> => {
	// A publish time a hand edit broke bounds nothing but today.
	const publishedOn = localDayOf(ctx, entry.at) ?? day;
	const today = daysNow(ctx).today;
	if (day >= publishedOn && day <= today) return Effect.void;
	return Effect.fail(
		fail(
			"usage",
			`--read-on ${day} is ${day < publishedOn ? `before ${entry.platform} got the post, on ${publishedOn}` : "after today"}. Nothing was recorded.`,
			`Pass the day the numbers were read, from ${publishedOn} to ${today}.`,
		),
	);
};

const withEntryReading = (post: Post, entry: PublishedEntry, reading: Reading): Post => ({
	...post,
	published: (post.published ?? []).map((other) =>
		other.platform === entry.platform
			? { ...other, stats: withReading(other.stats ?? [], reading) }
			: other,
	),
});

export const postStats = defineOperation({
	name: "post_stats",
	description:
		"Record how a published post did on one platform, as the user read it in the platform's insights: views, likes, comments, shares, saves, follows gained, average watch seconds, and the percentages who watched to the end and who didn't swipe away. Give any of them. One reading per day: the same day again replaces it, other days are kept. Works on archived posts. Nothing is fetched from the platform.",
	params: statsParams,
	output: Schema.Struct({
		platform: Platform,
		reading: Reading,
		/** How many days the platform has readings for, this one included. */
		readings: Schema.Int,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: [
		"views",
		"likes",
		"comments",
		"shares",
		"saves",
		"follows",
		"avgWatchSec",
		"completedPct",
		"stayedPct",
	],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("post_stats")(function* (input, ctx) {
		const before = yield* readPost(ctx, input.post);
		// Not `refuseArchived`: an archived post still takes its numbers.
		yield* refuseUnknownKeys(before, "post stats");
		const day = (yield* dayFlag(ctx, "read-on", input.readOn)) ?? daysNow(ctx).today;
		const reading = yield* readingOf(input, day);
		yield* checkDay(ctx, yield* entryOn(before, input), day);
		const post = yield* updatePost(ctx, input.post, "post stats", (current) =>
			Effect.map(entryOn(current, input), (entry) => withEntryReading(current, entry, reading)),
		);
		const readings = (yield* entryOn(post, input)).stats?.length ?? 0;
		return { platform: input.platform, reading, readings, ...(yield* nextOf(ctx, post)) };
	}),
	render: (o) =>
		[
			`Recorded ${o.platform}'s numbers for ${o.reading.day} (${o.readings} ${o.readings === 1 ? "day" : "days"} read).`,
			`Next: ${o.next}`,
		].join("\n"),
});
