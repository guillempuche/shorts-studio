// `post report`: one row per video or carousel (how it was made, where it went and how it did there)
// as a Markdown table, CSV or JSON, so the user can compare posts in a spreadsheet or a database.
// It changes nothing.

import { existsSync } from "node:fs";
import {
	countedOnce,
	type PostFacts,
	ReportRow,
	reportRowsOf,
	sortRows,
	toCsv,
	toMarkdownTable,
} from "@shorts-studio/domain/report";
import { isRate, latestReading } from "@shorts-studio/domain/stats";
import {
	dayFlag,
	daysBetween,
	fail,
	fullPath,
	localDayOf,
	RELATIVE_PATH,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	attemptsOf,
	defineOperation,
	Metric,
	Platform,
	type Post,
	type PublishedEntry,
	p,
	readHistory,
	readPosts,
	Stage,
	stageOf,
	worldsInUse,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { type LedgerEntry, readLedger, spent } from "../ledger.ts";

const FORMATS = ["md", "csv", "json"] as const;
type Format = (typeof FORMATS)[number];

/** The attempts' experiments, each once, in the order first tried. */
const experimentsOf = (attempts: ReturnType<typeof attemptsOf>): ReadonlyArray<string> => [
	...new Set(attempts.flatMap((attempt) => attempt.experiment ?? [])),
];

/** What the post's history and the ledger say about it. */
export const factsOf = Effect.fn("factsOf")(function* (
	ctx: Context,
	post: Post,
	ledger: ReadonlyArray<LedgerEntry>,
) {
	// A fork's copies count on the post that paid for them.
	const attempts = attemptsOf(yield* readHistory(ctx, post.slug)).filter(
		(attempt) => attempt.from === undefined,
	);
	const facts: PostFacts = {
		stage: stageOf(post),
		experiments: experimentsOf(attempts),
		attempts: attempts.length,
		spentUsd: spent(ledger, { post: post.slug }),
		daysAfter: daysAfterOf(ctx, post.published),
		carouselDaysAfter: daysAfterOf(ctx, post.publishedCarousels),
	};
	return facts;
});

/** Whether its video or its carousel is up anywhere. */
const isPublished = (post: Post): boolean =>
	[...(post.published ?? []), ...(post.publishedCarousels ?? [])].length > 0;

/** Days from each platform's publish day to its latest reading, in the machine's time zone. */
const daysAfterOf = (
	ctx: Context,
	entries: ReadonlyArray<PublishedEntry> | undefined,
): PostFacts["daysAfter"] =>
	Object.fromEntries(
		(entries ?? []).flatMap((entry) => {
			const latest = latestReading(entry.stats ?? []);
			const publishedOn = localDayOf(ctx, entry.at);
			return latest === undefined || publishedOn === undefined
				? []
				: [[entry.platform, daysBetween(publishedOn, latest.day)]];
		}),
	);

const textOf = (format: Format, rows: ReadonlyArray<ReportRow>, platform?: Platform): string =>
	format === "csv"
		? toCsv(rows)
		: format === "json"
			? `${JSON.stringify(rows, null, 2)}\n`
			: toMarkdownTable(rows, platform);

/** A rate (watch time, percentages) means something only within one platform's audience. */
const refuseRateWithoutPlatform = (sort: Metric | undefined, platform: Platform | undefined) =>
	sort !== undefined && isRate(sort) && platform === undefined
		? Effect.fail(
				fail(
					"usage",
					`--sort ${sort} compares viewers of one platform, so it needs --platform.`,
					`Add --platform instagram, tiktok or youtube, or sort by a count such as views.`,
				),
			)
		: Effect.void;

/**
 * Writes the report to `file`. A file already there is replaced only with `force`: the path comes
 * from the caller, an agent's included, and may name anything the user can write.
 */
const writeReport = (file: string, text: string, force: boolean) =>
	existsSync(file) && !force
		? Effect.fail(
				fail(
					"conflict",
					`${file} is already there, so the report wasn't written.`,
					"Pass --force to replace it, or write the report to another file.",
				),
			)
		: writeFileAtomic(file, text);

export const postReport = defineOperation({
	name: "post_report",
	description:
		"One row per post, and one more for a carousel posted beside a video (what says which): stage, experiments, the hook, attempts, spend, each platform's URL and AI label, length, beats, slides, models, and each platform's latest numbers (post stats) with how many days after publishing they were read, as a Markdown table (counts summed over platforms, or one platform's numbers with platform), CSV or JSON (every number). Filter by stage, day, a first day (since), experiment, world (a beat in it), platform (published there) or published. sort orders by a number, highest first, those without it last: counts are summed over platforms; a rate (avgWatchSec, completedPct, stayedPct) needs platform. Archived posts are listed only by stage archived, as in post list, or when sorting or with published. Written to out when given (a file already there only with force), else printed. Changes no post.",
	params: {
		stage: p.optional(p.literals(Stage.literals, "Only posts at this stage")),
		day: p.optional(p.string("Only posts of this day: today or YYYY-MM-DD")),
		since: p.optional(p.string("Only posts from this day on: today or YYYY-MM-DD")),
		experiment: p.optional(p.string("Only posts with an attempt tagged with this experiment")),
		world: p.optional(p.string("Only posts with a beat in this world")),
		platform: p.optional(
			p.literals(Platform.literals, "Only posts published there; Markdown shows its numbers"),
		),
		published: p.boolean("Only posts published somewhere, archived ones included"),
		sort: p.optional(
			p.literals(
				Metric.literals,
				"Order by this number, highest first, posts without it last; archived posts included",
			),
		),
		format: p.optional(p.literals(FORMATS, "md (default), csv or json")),
		out: p.optional(
			p.string(`File to write the report to, instead of printing it; ${RELATIVE_PATH}`),
		),
		force: p.boolean("Replace the file --out names when it's already there"),
	},
	output: Schema.Struct({
		format: Schema.Literals(FORMATS),
		rows: Schema.Array(ReportRow),
		/** The report as text, when it wasn't written to a file. */
		text: Schema.optionalKey(Schema.String),
		file: Schema.optionalKey(Schema.String),
		/** Posts whose post.json can't be read, each with its error's fix. */
		unreadable: Schema.Array(Schema.Struct({ slug: Schema.String, fix: Schema.String })),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("post_report")(function* (input, ctx) {
		const day = yield* dayFlag(ctx, "day", input.day);
		const since = yield* dayFlag(ctx, "since", input.since);
		yield* refuseRateWithoutPlatform(input.sort, input.platform);
		const format = input.format ?? "md";
		const { posts, unreadable } = yield* readPosts(ctx);
		const ledger = yield* readLedger(ctx);
		// A post's slug starts with its day, so days compare as text.
		const inRange = (slug: string) =>
			(day === undefined || slug.startsWith(day)) &&
			(since === undefined || slug.slice(0, 10) >= since);
		// Archived posts show when asked for by stage, as in post list, or when comparing how posts
		// did: the skill archives a post once it's up, before its numbers come.
		const withArchived = input.sort !== undefined || input.published;
		const atStage = (post: Post) =>
			input.stage === undefined
				? withArchived || stageOf(post) !== "archived"
				: stageOf(post) === input.stage;
		const publishedAsAsked = ({ urls }: ReportRow) =>
			input.platform === undefined
				? !input.published || Object.keys(urls).length > 0
				: urls[input.platform] !== undefined;
		const rows: Array<ReportRow> = [];
		for (const { slug, post } of posts) {
			if (!inRange(slug) || !atStage(post)) continue;
			if (input.world !== undefined && !worldsInUse(post).includes(input.world)) continue;
			// Before its history is read, which a long list of posts would make slow.
			if ((input.published || input.platform !== undefined) && !isPublished(post)) continue;
			const facts = yield* factsOf(ctx, post, ledger);
			if (input.experiment !== undefined && !facts.experiments.includes(input.experiment)) continue;
			rows.push(...reportRowsOf(post, facts).filter(publishedAsAsked));
		}
		const counted = countedOnce(rows);
		const sorted =
			input.sort === undefined ? counted : sortRows(counted, input.sort, input.platform);
		const text = textOf(format, sorted, input.platform);
		const file = input.out === undefined ? undefined : fullPath(input.out);
		if (file !== undefined) yield* writeReport(file, text, input.force);
		return {
			format,
			rows: sorted,
			...(file === undefined ? { text } : { file }),
			// A post that can't be read has no stage, so a report by stage leaves it out, as batches do.
			unreadable: unreadable
				.filter(({ slug }) => input.stage === undefined && inRange(slug))
				.map(({ slug, error }) => ({ slug, fix: error.fix })),
		};
	}),
	render: (o) =>
		[
			o.file === undefined
				? (o.text ?? "").trimEnd()
				: `Wrote ${o.rows.length} ${o.rows.length === 1 ? "row" : "rows"} to ${o.file}`,
			...o.unreadable.map(({ slug, fix }) => `! ${slug} left out, since it can't be read: ${fix}`),
		].join("\n"),
});
