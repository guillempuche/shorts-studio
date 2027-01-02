// `post stats`: records how a published post did on one platform, as the user read it in the
// platform's insights. The numbers are typed in, by the user or an agent; nothing is fetched.
//
// It works on archived posts too: the skill archives a post once it's up, and its numbers come
// days later. They describe the post rather than change it, so `post report` can compare posts.

import { withReading } from "@shorts-studio/domain/stats";
import {
	agentStep,
	dayFlag,
	daysNow,
	definedArgs,
	fail,
	localDayOf,
	type ShortsError,
	userStep,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	CarouselPlatform,
	COUNTS,
	defineOperation,
	hasCarousel,
	type InputOf,
	isCarouselOnly,
	METRICS,
	type Metric,
	Platform,
	type Post,
	Publishable,
	type PublishedEntry,
	p,
	RATES,
	Reading,
	readPost,
	refuseUnknownKeys,
	updatePost,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { NextFields, nextOf } from "./post.ts";

const total = (what: string) =>
	p.optional(p.int(`${what}, as the platform shows it: a whole number of 0 or more`));
const percent = (what: string) => p.optional(p.number(`${what}: a percentage from 0 to 100`));

const statsParams = {
	post: p.string("Post slug"),
	platform: p.literals(Platform.literals, "The platform the numbers are from"),
	what: p.optional(
		p.literals(
			Publishable.literals,
			"Whose numbers: the post's video or its carousel. Needed when both are on that platform",
		),
	),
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

const isCarouselPlatform = Schema.is(CarouselPlatform);

/** The flags each number is given with, for messages. */
const FLAGS =
	"--views, --likes, --comments, --shares, --saves, --follows, --avg-watch-sec, --completed-pct or --stayed-pct";

/** The numbers given, without the ones left out. */
const numbersOf = (input: StatsInput): Partial<Record<Metric, number>> =>
	Object.fromEntries(
		METRICS.flatMap((metric) => (input[metric] === undefined ? [] : [[metric, input[metric]]])),
	);

/** Whether a number only a video has was given. */
const hasWatchNumbers = (input: StatsInput): boolean =>
	RATES.some((rate) => input[rate] !== undefined);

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

/** Every place the post went up: its video's, then its carousel's. */
const placesOf = (post: Post): ReadonlyArray<Place> => [
	...(post.published ?? []).map((entry) => ({ what: "video" as const, entry })),
	...(post.publishedCarousels ?? []).map((entry) => ({ what: "carousel" as const, entry })),
];

interface Place {
	readonly what: Publishable;
	readonly entry: PublishedEntry;
}

/** "tiktok (the video), instagram (the carousel)"; only the platforms for a post with no carousel. */
const placesNamed = (post: Post): string => {
	const places = placesOf(post);
	return hasCarousel(post)
		? places.map(({ what, entry }) => `${entry.platform} (the ${what})`).join(", ")
		: places.map(({ entry }) => entry.platform).join(", ");
};

/** Why `post` can't take numbers for `platform`: it isn't published there. */
const notPublished = (post: Post, input: StatsInput): ShortsError => {
	const places = placesOf(post);
	if (input.what === "video" && isCarouselOnly(post)) {
		const isUp = places.some(({ entry }) => entry.platform === input.platform);
		return fail(
			"usage",
			`${post.slug} is only a carousel, so it has no video to take numbers. Nothing was recorded.`,
			"Give the carousel's numbers with --what carousel, once it's recorded there.",
			[
				isUp && !hasWatchNumbers(input)
					? agentStep("post_stats", definedArgs({ ...input, what: "carousel" }))
					: agentStep("post_show", { post: post.slug }),
			],
		);
	}
	const what = input.what ?? (isCarouselOnly(post) ? "carousel" : undefined);
	if (what === "carousel" && !isCarouselPlatform(input.platform)) {
		return fail(
			"usage",
			`A carousel is posted on ${CarouselPlatform.literals.join(" or ")}, not ${input.platform}. Nothing was recorded.`,
			`Pass --platform ${CarouselPlatform.literals.join(" or ")}.`,
		);
	}
	const publish = agentStep(
		"post_publish",
		definedArgs({ post: post.slug, platform: input.platform, what, url: "<url>" }),
	);
	if (places.length === 0) {
		return fail(
			"conflict",
			`${post.slug} isn't published anywhere yet, so there are no numbers to record. Nothing was recorded.`,
			`Record where it went up first: ${publish.cli}`,
			[publish],
		);
	}
	const wanted =
		input.what === undefined ? input.platform : `${input.platform} (the ${input.what})`;
	return fail(
		"conflict",
		`${post.slug} is published on ${placesNamed(post)}, not ${wanted}. Nothing was recorded.`,
		`Give the numbers of one of those, or record ${wanted} first: ${publish.cli}`,
		[publish],
	);
};

/** Asks which one the numbers are for, when the platform has both. */
const askWhich = (post: Post, input: StatsInput): ShortsError => {
	const ask = `ask the user which one the numbers are for on ${input.platform}: the video or the carousel`;
	// A carousel takes no watch numbers, so with one of those it can't be meant.
	const takes = Publishable.literals.filter((what) => what === "video" || !hasWatchNumbers(input));
	return fail(
		"usage",
		`${post.slug}'s video and its carousel are both on ${input.platform}. Nothing was recorded.`,
		`First ${ask}, then run it again with --what video or --what carousel.`,
		[
			userStep(undefined, ask),
			...takes.map((what, i) =>
				agentStep("post_stats", definedArgs({ ...input, what }), {
					or: i > 0,
					note: `if they're the ${what}'s`,
				}),
			),
		],
	);
};

/** The one place the numbers are for, or why there isn't one. */
const placeOn = (post: Post, input: StatsInput): Effect.Effect<Place, ShortsError> => {
	const [place, another] = placesOf(post).filter(
		({ what, entry }) =>
			entry.platform === input.platform && (input.what === undefined || what === input.what),
	);
	if (place === undefined) return Effect.fail(notPublished(post, input));
	// Watch numbers say the video was meant, though only the carousel is there: its counts mustn't
	// end up as the carousel's.
	const meansVideo = input.what === undefined && hasWatchNumbers(input) && !isCarouselOnly(post);
	if (another === undefined && place.what === "carousel" && meansVideo) {
		return Effect.fail(notPublished(post, { ...input, what: "video" }));
	}
	return another === undefined ? Effect.succeed(place) : Effect.fail(askWhich(post, input));
};

/** Watch time and who watched to the end are a video's: no platform shows them for a carousel. */
const refuseWatchNumbers = (
	input: StatsInput,
	{ what }: Place,
): Effect.Effect<void, ShortsError> =>
	what === "carousel" && hasWatchNumbers(input)
		? Effect.fail(
				fail(
					"usage",
					`A carousel has no watch numbers (${RATES.join(", ")}). Nothing was recorded.`,
					`Give any of ${COUNTS.join(", ")} instead.`,
				),
			)
		: Effect.void;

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

/** `entries` with `reading` among those of `platform`. */
const withReadingOn = <E extends PublishedEntry>(
	entries: ReadonlyArray<E>,
	platform: Platform,
	reading: Reading,
): ReadonlyArray<E> =>
	entries.map((entry) =>
		entry.platform === platform
			? { ...entry, stats: withReading(entry.stats ?? [], reading) }
			: entry,
	);

const withPlaceReading = (post: Post, { what, entry }: Place, reading: Reading): Post =>
	what === "video"
		? { ...post, published: withReadingOn(post.published ?? [], entry.platform, reading) }
		: {
				...post,
				publishedCarousels: withReadingOn(post.publishedCarousels ?? [], entry.platform, reading),
			};

export const postStats = defineOperation({
	name: "post_stats",
	description:
		"Record how a published video or carousel did on one platform, as the user read it in the platform's insights: views, likes, comments, shares, saves, follows gained, and for a video average watch seconds and the percentages who watched to the end and who didn't swipe away. Give any of them. One reading per day: the same day again replaces it, other days are kept. Works on archived posts. Nothing is fetched from the platform.",
	params: statsParams,
	output: Schema.Struct({
		platform: Platform,
		what: Publishable,
		reading: Reading,
		/** How many days it has readings for there, this one included. */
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
		const place = yield* placeOn(before, input);
		yield* refuseWatchNumbers(input, place);
		yield* checkDay(ctx, place.entry, day);
		// The one just checked, even if the post's other one went up there meanwhile.
		const same = { ...input, what: place.what };
		const post = yield* updatePost(ctx, input.post, "post stats", (current) =>
			Effect.map(placeOn(current, same), (found) => withPlaceReading(current, found, reading)),
		);
		const readings = (yield* placeOn(post, same)).entry.stats?.length ?? 0;
		return {
			platform: input.platform,
			what: place.what,
			reading,
			readings,
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Recorded the ${o.what}'s numbers on ${o.platform} for ${o.reading.day} (${o.readings} ${o.readings === 1 ? "day" : "days"} read).`,
			`Next: ${o.next}`,
		].join("\n"),
});
