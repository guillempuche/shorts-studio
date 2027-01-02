// The note `note export` writes for a post, for the user's notes app: the report's row as YAML
// frontmatter (which Obsidian, Logseq and Foam read as properties), then the post's copy.
//
// The note is shorts-studio's, rewritten whole each time. Its marker says so, and a file without
// it is never written over: it may be the user's own note. Every value is written as JSON, which
// is valid YAML, so a URL or hook holding a line break, `#` or quotes can't add a key.

import type { Platform, Post } from "@shorts-studio/manifest";
import { METRICS } from "@shorts-studio/manifest";
import { Result, Schema } from "effect";
import { parse as parseYaml } from "effect/encoding/Yaml";
import { copyMarkdown } from "./copy.ts";
import { type ReportRow, type ReportRows, URL_PLATFORMS } from "./report.ts";
import { METRIC_COLUMN } from "./stats.ts";

export const MARKER_KEY = "shorts-studio";
export const MARKER_VALUE = "generated";

/** The frontmatter of a note shorts-studio wrote: the marker, whatever else the note holds. */
const isMarked = Schema.is(Schema.Struct({ [MARKER_KEY]: Schema.Literal(MARKER_VALUE) }));

const FOOTER =
	"_Written by shorts-studio (note export). Edits here are replaced: link to this note from your own._";

/** The frontmatter's keys and values, in the order they're written. */
const propertiesOf = (
	rows: ReportRows,
	syncedAt: string,
): ReadonlyArray<readonly [string, unknown]> => {
	// The post's own facts are in each of its rows.
	const [row] = rows;
	return [
		[MARKER_KEY, MARKER_VALUE],
		["post", row.post],
		...(row.title === undefined ? [] : [["title", row.title] as const]),
		["stage", row.stage],
		["created", row.created],
		["experiments", row.experiments],
		...(row.hook === undefined ? [] : [["hook", row.hook] as const]),
		["attempts", row.attempts],
		["spent-usd", row.spentUsd],
		...rows.flatMap((each) =>
			eachPlatform(each, (platform, name) => {
				const url = each.urls[platform];
				return url === undefined ? [] : [[name, url] as const];
			}),
		),
		...rows.flatMap((each) =>
			eachPlatform(each, (platform, name) => {
				const label = each.aiLabels[platform];
				return label === undefined ? [] : [[`${name}-ai-label`, label] as const];
			}),
		),
		...(row.lengthSec === undefined ? [] : [["length-sec", row.lengthSec] as const]),
		["beats", row.beats ?? 0],
		...rows.flatMap(({ slides }) => (slides === undefined ? [] : [["slides", slides] as const])),
		["models", row.models],
		...rows.flatMap((each) =>
			eachPlatform(each, (platform, name) => readingProperties(each, platform, name)),
		),
		["synced", syncedAt],
	];
};

/**
 * `row`'s properties on each platform. Their names start with the platform, or for a carousel with
 * `tiktok-carousel`, so they don't clash with the video's in the same note.
 */
const eachPlatform = (
	row: ReportRow,
	properties: (platform: Platform, name: string) => ReadonlyArray<readonly [string, unknown]>,
): ReadonlyArray<readonly [string, unknown]> =>
	URL_PLATFORMS.flatMap((platform) =>
		properties(platform, row.what === "carousel" ? `${platform}-carousel` : platform),
	);

/** A platform's latest reading, when it has one: its day, its age, and the numbers it holds. */
const readingProperties = (
	row: ReportRow,
	platform: Platform,
	name: string,
): ReadonlyArray<readonly [string, unknown]> => {
	const reading = row.stats[platform];
	if (reading === undefined) return [];
	return [
		[`${name}-read`, reading.day],
		...(reading.daysAfter === undefined
			? []
			: [[`${name}-days-after`, reading.daysAfter] as const]),
		...METRICS.flatMap((metric) => {
			const value = reading[metric];
			const key = `${name}-${METRIC_COLUMN[metric].replaceAll("_", "-")}`;
			return value === undefined ? [] : [[key, value] as const];
		}),
	];
};

/** One note per post: its video's facts and its posted carousel's together. */
export const noteOf = (rows: ReportRows, post: Post, syncedAt: string): string => {
	const [row] = rows;
	const frontmatter = propertiesOf(rows, syncedAt)
		.map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
		.join("\n");
	const copy = post.copy === undefined ? [] : [copyMarkdown(post.copy).trimEnd(), ""];
	return [`---\n${frontmatter}\n---`, `# ${row.title ?? row.post}`, "", ...copy, FOOTER, ""].join(
		"\n",
	);
};

/** The frontmatter's text: between a first line `---` and the next `---` or `...` line. */
const frontmatterOf = (text: string): string | undefined => {
	// A byte-order mark, which some Windows editors add, would hide the opening `---`.
	const lines = text.replace(/^\uFEFF/u, "").split(/\r?\n/u);
	if (lines[0]?.trimEnd() !== "---") return undefined;
	const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/u.test(line));
	return end === -1 ? undefined : lines.slice(1, end).join("\n");
};

/**
 * Whether shorts-studio wrote this note: its frontmatter has the marker. Read as YAML, so a notes
 * app that rewrote the properties (dropping the quotes, reordering them) still counts.
 */
export const isGenerated = (text: string): boolean => {
	const frontmatter = frontmatterOf(text);
	if (frontmatter === undefined) return false;
	return isMarked(Result.getOrUndefined(parseYaml(frontmatter)));
};

/** The note without its sync time, to tell whether anything else changed. */
export const withoutSyncTime = (text: string): string => text.replace(/^synced: .*$/mu, "");
