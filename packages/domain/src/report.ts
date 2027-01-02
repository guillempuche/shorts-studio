// What `post report` lists and `note export` writes about a post: one row of facts, the same in
// a table, a spreadsheet or a note, so the user can compare posts by stage and experiment. A
// carousel has a row of its own, so its numbers are never added to a video's.

import {
	AiLabel,
	COUNTS,
	isAiImage,
	isCarouselOnly,
	METRICS,
	type Metric,
	Platform,
	type Post,
	Publishable,
	type PublishedEntry,
	type Reading,
	ReadingDay,
	ReadingNumbers,
	Stage,
} from "@shorts-studio/manifest";
import { Schema } from "effect";
import { isRate, latestReading, METRIC_COLUMN } from "./stats.ts";

/** What a post's history and the spend ledger say about it, read by the use case. */
export interface PostFacts {
	readonly stage: Stage;
	/** The experiments its attempts were tagged with, each once, in the order first tried. */
	readonly experiments: ReadonlyArray<string>;
	readonly attempts: number;
	readonly spentUsd: number;
	/** Days from each platform's publish day to its latest reading, in the machine's time zone. */
	readonly daysAfter: Partial<Record<Platform, number>>;
	/** The same for the carousel's platforms. */
	readonly carouselDaysAfter: Partial<Record<Platform, number>>;
}

/** A platform's latest numbers, the day they were read, and how long after publishing. */
export const LatestReading = Schema.Struct({
	day: ReadingDay,
	/** Absent when the publish time can't be read, say after a hand edit. */
	daysAfter: Schema.optionalKey(Schema.Int),
	...ReadingNumbers,
});
export type LatestReading = typeof LatestReading.Type;

const optionalUrl = Schema.optionalKey(Schema.String);
const optionalLabel = Schema.optionalKey(AiLabel);
const optionalReading = Schema.optionalKey(LatestReading);

export const ReportRow = Schema.Struct({
	post: Schema.String,
	/** Whose row it is: a post with a video and a posted carousel has one for each. */
	what: Publishable,
	title: Schema.optionalKey(Schema.String),
	created: Schema.String,
	stage: Stage,
	experiments: Schema.Array(Schema.String),
	/** The title shown on the draft; for a carousel, its first slide's. */
	hook: Schema.optionalKey(Schema.String),
	/** The whole post's. Left out of a carousel's row beside its video's, so a sum counts them once. */
	attempts: Schema.optionalKey(Schema.Int),
	spentUsd: Schema.optionalKey(Schema.Finite),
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
	/** What was published: the final video's length, else the draft's. */
	lengthSec: Schema.optionalKey(Schema.Finite),
	/** None for a carousel. */
	beats: Schema.optionalKey(Schema.Int),
	/** How many slides a carousel has: as posted, once it is. */
	slides: Schema.optionalKey(Schema.Int),
	/** The models of the generated images and AI clips the post shows, each once. */
	models: Schema.Array(Schema.String),
	/** How it did, by platform: absent until `post stats` records a reading there. */
	stats: Schema.Struct({
		instagram: optionalReading,
		tiktok: optionalReading,
		youtube: optionalReading,
		other: optionalReading,
	}),
});
export type ReportRow = typeof ReportRow.Type;

/** Platforms in the order reports list their URLs. */
export const URL_PLATFORMS = Platform.literals;

/** Dollars to the hundredth of a cent: an image costs a fraction of a cent. */
const roundedUsd = (usd: number): number => Math.round(usd * 10_000) / 10_000;

/**
 * The models behind what each beat shows, in beat order, each once. A beat counts by its clip when
 * it has one, since the video shows that. An image imported from an AI elsewhere (a Midjourney
 * download) names its model; the user's own image or clip has none.
 */
export const modelsOf = (post: Post): ReadonlyArray<string> => {
	const models = (post.beats?.items ?? []).flatMap((beat) => {
		if (beat.clip !== undefined) return beat.clip.ai === undefined ? [] : [beat.clip.ai.model];
		return beat.image !== undefined && isAiImage(beat.image) ? [beat.image.model] : [];
	});
	return [...new Set(models)];
};

const withDaysAfter = (reading: Reading, daysAfter: number | undefined): LatestReading =>
	daysAfter === undefined ? reading : { ...reading, daysAfter };

/** Where it went up, each platform's label, and its latest reading with that reading's age. */
const publishedFacts = (
	entries: ReadonlyArray<PublishedEntry>,
	daysAfter: PostFacts["daysAfter"],
): Pick<ReportRow, "urls" | "aiLabels" | "stats"> => ({
	urls: Object.fromEntries(entries.map((entry) => [entry.platform, entry.url])),
	aiLabels: Object.fromEntries(
		entries.flatMap((entry) =>
			entry.aiLabel === undefined ? [] : [[entry.platform, entry.aiLabel]],
		),
	),
	stats: Object.fromEntries(
		entries.flatMap((entry) => {
			const latest = latestReading(entry.stats ?? []);
			return latest === undefined
				? []
				: [[entry.platform, withDaysAfter(latest, daysAfter[entry.platform])]];
		}),
	),
});

/** What both of a post's rows say. */
const postFacts = (post: Post, facts: PostFacts) => ({
	post: post.slug,
	...(post.brief?.title === undefined ? {} : { title: post.brief.title }),
	created: post.createdAt,
	stage: facts.stage,
	experiments: facts.experiments,
	attempts: facts.attempts,
	spentUsd: roundedUsd(facts.spentUsd),
});

const videoRowOf = (post: Post, facts: PostFacts): ReportRow => ({
	...postFacts(post, facts),
	what: "video",
	...(post.script?.hook === undefined ? {} : { hook: post.script.hook }),
	...lengthOf(post),
	beats: post.beats?.items.length ?? 0,
	models: modelsOf(post),
	...publishedFacts(post.published ?? [], facts.daysAfter),
});

const carouselRowOf = (post: Post, facts: PostFacts): ReportRow => {
	const published = post.publishedCarousels ?? [];
	// As it went up, whatever happened to the slides since. The last one, if platforms differ.
	const posted = published.at(-1);
	const hook = posted?.hook ?? post.carousel?.slides[0]?.title;
	return {
		...postFacts(post, facts),
		what: "carousel",
		...(hook === undefined ? {} : { hook }),
		slides: posted?.slides ?? post.carousel?.slides.length ?? 0,
		models: [],
		...publishedFacts(published, facts.carouselDaysAfter),
	};
};

/** One post's rows: there's always one. */
export type ReportRows = readonly [ReportRow, ...ReadonlyArray<ReportRow>];

/**
 * A post's rows: its video's, unless it's only a carousel, then its carousel's, once posted. Each
 * has the post's attempts and spend, which `countedOnce` leaves on one of them.
 */
export const reportRowsOf = (post: Post, facts: PostFacts): ReportRows => {
	if (isCarouselOnly(post)) return [carouselRowOf(post, facts)];
	const posted = (post.publishedCarousels ?? []).length > 0;
	return [videoRowOf(post, facts), ...(posted ? [carouselRowOf(post, facts)] : [])];
};

/**
 * `rows` with each post's attempts and spend on one row, so a column's sum is right: a carousel's
 * row leaves them out while its post's video is listed too. Filter first, or the spend is lost.
 */
export const countedOnce = (rows: ReadonlyArray<ReportRow>): ReadonlyArray<ReportRow> => {
	const videos = new Set(rows.filter((row) => row.what === "video").map((row) => row.post));
	return rows.map((row) => {
		if (row.what === "video" || !videos.has(row.post)) return row;
		const { attempts: _, spentUsd: __, ...rest } = row;
		return rest;
	});
};

const lengthOf = (post: Post): { readonly lengthSec?: number } => {
	const seconds = post.final?.durationSec ?? post.draft?.durationSec;
	return seconds === undefined ? {} : { lengthSec: seconds };
};

/**
 * A row's `metric`: on `platform`'s latest reading, or, without one, a count summed over the
 * platforms that have it. A rate isn't summed, so it's absent without a platform.
 */
export const metricOf = (
	row: ReportRow,
	metric: Metric,
	platform?: Platform,
): number | undefined => {
	if (platform !== undefined) return row.stats[platform]?.[metric];
	if (isRate(metric)) return undefined;
	const values = URL_PLATFORMS.flatMap((each) => row.stats[each]?.[metric] ?? []);
	return values.length === 0 ? undefined : values.reduce((sum, value) => sum + value, 0);
};

/** Rows by `metric`, highest first, those without it last; ties keep their order. */
export const sortRows = (
	rows: ReadonlyArray<ReportRow>,
	metric: Metric,
	platform?: Platform,
): ReadonlyArray<ReportRow> =>
	rows
		.map((row) => ({ row, value: metricOf(row, metric, platform) }))
		.sort((a, b) => (b.value ?? Number.NEGATIVE_INFINITY) - (a.value ?? Number.NEGATIVE_INFINITY))
		.map(({ row }) => row);

type Column = readonly [string, (row: ReportRow) => string];

const cellOf = (value: number | undefined): string => (value === undefined ? "" : String(value));

const POST: Column = ["post", (row) => row.post];
const WHAT: Column = ["what", (row) => row.what];
const SLIDES: Column = ["slides", (row) => cellOf(row.slides)];

/** The columns every format has after the post: how it was made, and where it went. */
const MADE_COLUMNS: ReadonlyArray<Column> = [
	["title", (row) => row.title ?? ""],
	["created", (row) => row.created],
	["stage", (row) => row.stage],
	["experiments", (row) => row.experiments.join("; ")],
	["hook", (row) => row.hook ?? ""],
	["attempts", (row) => cellOf(row.attempts)],
	["spent_usd", (row) => cellOf(row.spentUsd)],
	...URL_PLATFORMS.map(
		(platform) => [platform, (row: ReportRow) => row.urls[platform] ?? ""] as const,
	),
	// After the URLs, so the columns before them keep their places.
	...URL_PLATFORMS.map(
		(platform) =>
			[`${platform}_ai_label`, (row: ReportRow) => row.aiLabels[platform] ?? ""] as const,
	),
	["length_sec", (row) => cellOf(row.lengthSec)],
	["beats", (row) => cellOf(row.beats)],
	["models", (row) => row.models.join("; ")],
];

/** One platform's latest reading: its day, its age, and every number. */
const readingColumns = (platform: Platform, prefix: string): ReadonlyArray<Column> => [
	[`${prefix}read`, (row) => row.stats[platform]?.day ?? ""],
	[`${prefix}days_after`, (row) => cellOf(row.stats[platform]?.daysAfter)],
	...METRICS.map(
		(metric) =>
			[
				`${prefix}${METRIC_COLUMN[metric]}`,
				(row: ReportRow) => cellOf(row.stats[platform]?.[metric]),
			] as const,
	),
];

/** CSV: every platform's every number, so a spreadsheet can compare any of them. */
const CSV_COLUMNS: ReadonlyArray<Column> = [
	POST,
	...MADE_COLUMNS,
	...URL_PLATFORMS.flatMap((platform) => readingColumns(platform, `${platform}_`)),
	// Last, so the columns before them keep their places.
	WHAT,
	SLIDES,
];

/** Markdown, read on screen: the counts summed over platforms, or one platform's reading. */
const markdownColumns = (platform: Platform | undefined): ReadonlyArray<Column> => [
	POST,
	WHAT,
	...MADE_COLUMNS,
	SLIDES,
	...(platform === undefined
		? COUNTS.map((count) => [count, (row: ReportRow) => cellOf(metricOf(row, count))] as const)
		: readingColumns(platform, `${platform}_`)),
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
	[
		CSV_COLUMNS.map(([header]) => header),
		...rows.map((row) => CSV_COLUMNS.map(([, cell]) => cell(row))),
	]
		.map((cells) => cells.map(csvCell).join(","))
		.join("\r\n")
		.concat("\r\n");

/** A pipe or a line break would end a Markdown table's cell early. */
const markdownCell = (text: string): string =>
	text.replaceAll("|", "\\|").replaceAll(/\r?\n/gu, " ");

export const toMarkdownTable = (rows: ReadonlyArray<ReportRow>, platform?: Platform): string => {
	const columns = markdownColumns(platform);
	return [
		columns.map(([header]) => header),
		columns.map(() => "---"),
		...rows.map((row) => columns.map(([, cell]) => markdownCell(cell(row)))),
	]
		.map((cells) => `| ${cells.join(" | ")} |`)
		.join("\n")
		.concat("\n");
};
