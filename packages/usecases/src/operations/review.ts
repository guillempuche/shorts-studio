// `review wait`: how an agent hears that the user decided on the review page. It waits for a
// submission on the posts it names, then reads what was recorded from the posts themselves:
// `review/events.jsonl` only says which batches changed which posts.

import { verdictsOf } from "@shorts-studio/domain/attempts";
import { stageOf } from "@shorts-studio/domain/post";
import { daysNow, fail, isDay } from "@shorts-studio/kernel";
import { Duration, Effect, Option, Schema } from "effect";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { defineOperation, p } from "../operation.ts";
import { readPost } from "../post-store.ts";
import { lastSeq, type ReviewEvent, readEvents } from "../review-page/events.ts";
import { nextOf, PricedNextFields, withPrice } from "./post.ts";

/** How long `review wait` waits by default: a CLI run in the background, an MCP call within its client's limit. */
const DEFAULT_WAIT_SECONDS = { cli: 30 * 60, mcp: 50 } as const;

/** How often the events file is looked at. */
const POLL_MS = 250;

const UNITS: Readonly<Record<string, number>> = { s: 1, m: 60, h: 3600 };

/** `--timeout` in seconds: `50s`, `30m`, `2h`, or a bare number of seconds. */
const timeoutSeconds = (timeout: string | undefined, via: "cli" | "mcp") => {
	if (timeout === undefined) return Effect.succeed(DEFAULT_WAIT_SECONDS[via]);
	const match = /^(\d+)([smh]?)$/u.exec(timeout.trim());
	const seconds = match === null ? 0 : Number(match[1]) * (UNITS[match[2] || "s"] ?? 1);
	return seconds > 0
		? Effect.succeed(seconds)
		: Effect.fail(
				fail(
					"usage",
					`"${timeout}" isn't a time to wait.`,
					"Use seconds, minutes or hours: 50s, 30m, 2h.",
				),
			);
};

/** What the user recorded on one post in the batches waited for, read from the post. */
const PostDecided = Schema.Struct({
	post: Schema.String,
	stage: Schema.String,
	script: Schema.optionalKey(Schema.Literal("approved")),
	review: Schema.optionalKey(
		Schema.Struct({
			decision: Schema.String,
			note: Schema.optionalKey(Schema.String),
			beatNotes: Schema.optionalKey(
				Schema.Array(Schema.Struct({ beat: Schema.Int, note: Schema.String })),
			),
			notes: Schema.optionalKey(Schema.Array(Schema.String)),
		}),
	),
	carousels: Schema.Array(Schema.Struct({ platform: Schema.String, decision: Schema.String })),
	verdicts: Schema.Array(Schema.Struct({ attempt: Schema.String, verdict: Schema.String })),
	edits: Schema.Array(Schema.String),
	...PricedNextFields,
});

/** What `slug` holds from `batches`: each record counts only when one of them made it. */
const decidedOn = Effect.fn("review.decidedOn")(function* (
	ctx: Context,
	slug: string,
	batches: ReadonlySet<string>,
) {
	const post = yield* readPost(ctx, slug);
	const fromBatches = (record: { readonly batch?: string } | undefined) =>
		record?.batch !== undefined && batches.has(record.batch);

	const scriptApproved =
		post.script?.approvedBatch !== undefined && batches.has(post.script.approvedBatch);

	const review = post.review;
	const reviewed =
		review === undefined || !fromBatches(review)
			? undefined
			: {
					decision: review.decision,
					...(review.note === undefined ? {} : { note: review.note }),
					...(review.beatNotes === undefined ? {} : { beatNotes: review.beatNotes }),
					...(review.notes === undefined ? {} : { notes: review.notes.map((n) => n.text) }),
				};

	const carousels = Object.entries(post.carousel ?? {}).flatMap(([platform, each]) =>
		typeof each === "object" && each !== null && "review" in each && fromBatches(each.review)
			? [{ platform, decision: each.review?.decision ?? "" }]
			: [],
	);

	const verdicts = [...verdictsOf(yield* readHistory(ctx, slug)).values()]
		.filter(fromBatches)
		.map((v) => ({ attempt: v.attempt, verdict: v.verdict }));

	const edits = (post.pageEdits ?? [])
		.filter((edit) => batches.has(edit.batch))
		.map((edit) => (edit.beat === undefined ? edit.what : `${edit.what} of beat ${edit.beat}`));

	return {
		post: slug,
		stage: stageOf(post),
		...(scriptApproved ? { script: "approved" as const } : {}),
		...(reviewed === undefined ? {} : { review: reviewed }),
		carousels,
		verdicts,
		edits,
		...(yield* withPrice(ctx, post, yield* nextOf(ctx, post))),
	};
});

export const reviewWait = defineOperation({
	name: "review_wait",
	description:
		"Wait until the user submits decisions on the review page (review serve) for the posts named, then give what they recorded and each post's next step. Ends on the first submission, or with status pending when the time runs out (default 30m on the CLI, 50s over MCP): call it again with since, so nothing submitted in between is missed.",
	params: {
		post: p.optional(p.string("Wait for this post only")),
		day: p.optional(p.string("Wait for posts of this day: today or YYYY-MM-DD")),
		since: p.optional(p.int("The since a pending wait gave; default: submissions from now on")),
		timeout: p.optional(p.string("How long to wait: 50s, 30m, 2h")),
	},
	output: Schema.Struct({
		status: Schema.Literals(["submitted", "pending"]),
		/** Pass it as `since` to the next wait. */
		since: Schema.Int,
		posts: Schema.Array(PostDecided),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("review_wait")(function* (input, ctx, mode) {
		if (input.post !== undefined && input.day !== undefined) {
			return yield* fail(
				"usage",
				"--post and --day both pick posts; give one.",
				"review wait --post <slug>, or --day today.",
			);
		}
		// A name no post has would wait for nothing, so it fails as on any other command.
		if (input.post !== undefined) yield* readPost(ctx, input.post);
		const seconds = yield* timeoutSeconds(input.timeout, mode.via ?? "cli");
		const day = input.day === "today" ? daysNow(ctx).today : input.day;
		if (day !== undefined && !isDay(day)) {
			return yield* fail(
				"usage",
				`"${input.day}" isn't a day that exists.`,
				"Use today or a date written YYYY-MM-DD.",
			);
		}
		const matches = (slug: string) =>
			(input.post === undefined || slug === input.post) &&
			(day === undefined || slug.startsWith(day));
		const since = input.since ?? (yield* lastSeq(ctx));
		const relevant = (events: ReadonlyArray<ReviewEvent>) =>
			events.filter((event) => event.seq > since && event.posts.some(matches));
		const firstSubmitted = Effect.gen(function* () {
			for (;;) {
				const events = relevant(yield* readEvents(ctx));
				if (events.length > 0) return events;
				yield* Effect.sleep(Duration.millis(POLL_MS));
			}
		});
		const found = yield* Effect.timeoutOption(firstSubmitted, Duration.seconds(seconds));
		if (Option.isNone(found)) return { status: "pending" as const, since, posts: [] };
		const events = found.value;
		const batches = new Set(events.map((event) => event.batch));
		const slugs = [...new Set(events.flatMap((event) => event.posts.filter(matches)))];
		return {
			status: "submitted" as const,
			since: events.at(-1)?.seq ?? since,
			posts: yield* Effect.forEach(slugs, (slug) => decidedOn(ctx, slug, batches)),
		};
	}),
	render: (o) =>
		o.status === "pending"
			? `Nothing submitted yet. Wait again with: review wait --since ${o.since}`
			: o.posts
					.map((post) =>
						[
							`${post.post} (${post.stage}):`,
							...(post.script === undefined ? [] : ["  script approved"]),
							...(post.review === undefined
								? []
								: [
										`  draft: ${post.review.decision}${post.review.note === undefined ? "" : `: ${post.review.note}`}`,
										...(post.review.beatNotes ?? []).map((n) => `    beat ${n.beat}: ${n.note}`),
										...(post.review.notes ?? []).map((n) => `    ${n}`),
									]),
							...post.carousels.map((c) => `  ${c.platform} carousel: ${c.decision}`),
							...post.verdicts.map((v) => `  attempt ${v.attempt}: ${v.verdict}`),
							...post.edits.map((e) => `  edited: ${e}`),
							`  Next: ${post.next}`,
						].join("\n"),
					)
					.join("\n"),
});
