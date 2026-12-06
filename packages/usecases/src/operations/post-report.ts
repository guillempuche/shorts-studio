// `post report`: one row per post (stage, experiments, hook, attempts, spend, where it was
// published) as a Markdown table, CSV or JSON, so the user can compare posts in a spreadsheet or
// a database. It changes nothing.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { fail } from "@shorts-studio/domain/errors";
import { type Post, Stage, stageOf } from "@shorts-studio/domain/post";
import {
	type PostFacts,
	ReportRow,
	reportRowOf,
	toCsv,
	toMarkdownTable,
} from "@shorts-studio/domain/report";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { daysNow, isDay } from "../days.ts";
import { writeFileAtomic } from "../files.ts";
import { readHistory } from "../history.ts";
import { RELATIVE_PATH } from "../inputs.ts";
import { type LedgerEntry, readLedger, spent } from "../ledger.ts";
import { defineOperation, p } from "../operation.ts";
import { readPosts } from "../post-store.ts";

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
	const attempts = attemptsOf(yield* readHistory(ctx, post.slug));
	const facts: PostFacts = {
		stage: stageOf(post),
		experiments: experimentsOf(attempts),
		attempts: attempts.length,
		spentUsd: spent(ledger, { post: post.slug }),
	};
	return facts;
});

/** A day given as `today` or YYYY-MM-DD, as that date; anything else is a usage error. */
const dayOf = (ctx: Context, flag: string, day: string | undefined) => {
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

const textOf = (format: Format, rows: ReadonlyArray<ReportRow>): string =>
	format === "csv"
		? toCsv(rows)
		: format === "json"
			? `${JSON.stringify(rows, null, 2)}\n`
			: toMarkdownTable(rows);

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
		"One row per post: stage, experiments, the draft's hook, attempts, spend and each platform's URL and AI label, as a Markdown table, CSV or JSON. Filter by stage, day, a first day (since) or experiment. Archived posts are listed only by stage archived, as in post list. Written to out when given (a file already there only with force), else printed. Changes no post.",
	params: {
		stage: p.optional(p.literals(Stage.literals, "Only posts at this stage")),
		day: p.optional(p.string("Only posts of this day: today or YYYY-MM-DD")),
		since: p.optional(p.string("Only posts from this day on: today or YYYY-MM-DD")),
		experiment: p.optional(p.string("Only posts with an attempt tagged with this experiment")),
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
		const day = yield* dayOf(ctx, "day", input.day);
		const since = yield* dayOf(ctx, "since", input.since);
		const format = input.format ?? "md";
		const { posts, unreadable } = yield* readPosts(ctx);
		const ledger = yield* readLedger(ctx);
		// A post's slug starts with its day, so days compare as text.
		const inRange = (slug: string) =>
			(day === undefined || slug.startsWith(day)) &&
			(since === undefined || slug.slice(0, 10) >= since);
		// Archived posts show only when asked for by stage, as in post list.
		const atStage = (post: Post) =>
			input.stage === undefined ? stageOf(post) !== "archived" : stageOf(post) === input.stage;
		const rows: Array<ReportRow> = [];
		for (const { slug, post } of posts) {
			if (!inRange(slug) || !atStage(post)) continue;
			const facts = yield* factsOf(ctx, post, ledger);
			if (input.experiment !== undefined && !facts.experiments.includes(input.experiment)) continue;
			rows.push(reportRowOf(post, facts));
		}
		const text = textOf(format, rows);
		const file = input.out === undefined ? undefined : resolve(input.out);
		if (file !== undefined) yield* writeReport(file, text, input.force);
		return {
			format,
			rows,
			...(file === undefined ? { text } : { file }),
			// A post that can't be read has no stage, so a report by stage leaves it out, as batches do.
			unreadable: unreadable
				.filter(({ slug }) => input.stage === undefined && inRange(slug))
				.map(({ slug, error }) => ({ slug, fix: error.fix })),
		};
	}),
	render: (o) =>
		[
			o.file === undefined ? (o.text ?? "").trimEnd() : `Wrote ${o.rows.length} posts to ${o.file}`,
			...o.unreadable.map(({ slug, fix }) => `! ${slug} left out, since it can't be read: ${fix}`),
		].join("\n"),
});
