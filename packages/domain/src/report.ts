// What `post report` lists and `note export` writes about a post: one row of facts, the same in
// a table, a spreadsheet or a note, so the user can compare posts by stage and experiment.

import { Schema } from "effect";
import { AiLabel, Platform, type Post, Stage } from "./post.ts";

/** What a post's history and the spend ledger say about it, read by the use case. */
export interface PostFacts {
	readonly stage: Stage;
	/** The experiments its attempts were tagged with, each once, in the order first tried. */
	readonly experiments: ReadonlyArray<string>;
	readonly attempts: number;
	readonly spentUsd: number;
}

const optionalUrl = Schema.optionalKey(Schema.String);
const optionalLabel = Schema.optionalKey(AiLabel);

export const ReportRow = Schema.Struct({
	post: Schema.String,
	title: Schema.optionalKey(Schema.String),
	created: Schema.String,
	stage: Stage,
	experiments: Schema.Array(Schema.String),
	/** The title shown on the draft. */
	hook: Schema.optionalKey(Schema.String),
	attempts: Schema.Int,
	spentUsd: Schema.Finite,
	/** Where it was published, by platform. */
	urls: Schema.Struct({
		instagram: optionalUrl,
		tiktok: optionalUrl,
		youtube: optionalUrl,
		other: optionalUrl,
	}),
	/** The user's AI label decision, by platform: absent when unpublished or not recorded. */
	aiLabels: Schema.Struct({
		instagram: optionalLabel,
		tiktok: optionalLabel,
		youtube: optionalLabel,
		other: optionalLabel,
	}),
});
export type ReportRow = typeof ReportRow.Type;

/** Platforms in the order reports list their URLs. */
export const URL_PLATFORMS = Platform.literals;

/** Dollars to the hundredth of a cent: an image costs a fraction of a cent. */
const roundedUsd = (usd: number): number => Math.round(usd * 10_000) / 10_000;

export const reportRowOf = (post: Post, facts: PostFacts): ReportRow => ({
	post: post.slug,
	...(post.brief?.title === undefined ? {} : { title: post.brief.title }),
	created: post.createdAt,
	stage: facts.stage,
	experiments: facts.experiments,
	...(post.script?.hook === undefined ? {} : { hook: post.script.hook }),
	attempts: facts.attempts,
	spentUsd: roundedUsd(facts.spentUsd),
	urls: Object.fromEntries((post.published ?? []).map((entry) => [entry.platform, entry.url])),
	aiLabels: Object.fromEntries(
		(post.published ?? []).flatMap((entry) =>
			entry.aiLabel === undefined ? [] : [[entry.platform, entry.aiLabel]],
		),
	),
});

/** Each column: its header, and the cell's text for a row. */
const COLUMNS: ReadonlyArray<readonly [string, (row: ReportRow) => string]> = [
	["post", (row) => row.post],
	["title", (row) => row.title ?? ""],
	["created", (row) => row.created],
	["stage", (row) => row.stage],
	["experiments", (row) => row.experiments.join("; ")],
	["hook", (row) => row.hook ?? ""],
	["attempts", (row) => String(row.attempts)],
	["spent_usd", (row) => String(row.spentUsd)],
	...URL_PLATFORMS.map(
		(platform) => [platform, (row: ReportRow) => row.urls[platform] ?? ""] as const,
	),
	// After the URLs, so the columns before them keep their places.
	...URL_PLATFORMS.map(
		(platform) =>
			[`${platform}_ai_label`, (row: ReportRow) => row.aiLabels[platform] ?? ""] as const,
	),
];

/**
 * RFC 4180: a cell with a comma, quote or line break is quoted, its quotes doubled. A cell that
 * starts like a formula (`=`, `+`, `-`, `@`) gets a leading `'`, so a spreadsheet shows a hook such
 * as "-5 euros a day" as text instead of running it.
 */
const csvCell = (text: string): string => {
	const safe = /^[=+\-@]/u.test(text) ? `'${text}` : text;
	return /[",\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export const toCsv = (rows: ReadonlyArray<ReportRow>): string =>
	[COLUMNS.map(([header]) => header), ...rows.map((row) => COLUMNS.map(([, cell]) => cell(row)))]
		.map((cells) => cells.map(csvCell).join(","))
		.join("\r\n")
		.concat("\r\n");

/** A pipe or a line break would end a Markdown table's cell early. */
const markdownCell = (text: string): string =>
	text.replaceAll("|", "\\|").replaceAll(/\r?\n/gu, " ");

export const toMarkdownTable = (rows: ReadonlyArray<ReportRow>): string =>
	[
		COLUMNS.map(([header]) => header),
		COLUMNS.map(() => "---"),
		...rows.map((row) => COLUMNS.map(([, cell]) => markdownCell(cell(row)))),
	]
		.map((cells) => `| ${cells.join(" | ")} |`)
		.join("\n")
		.concat("\n");
