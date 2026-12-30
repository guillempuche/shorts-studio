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
import { type ReportRow, URL_PLATFORMS } from "./report.ts";
import { METRIC_COLUMN } from "./stats.ts";

export const MARKER_KEY = "shorts-studio";
export const MARKER_VALUE = "generated";

/** The frontmatter of a note shorts-studio wrote: the marker, whatever else the note holds. */
const isMarked = Schema.is(Schema.Struct({ [MARKER_KEY]: Schema.Literal(MARKER_VALUE) }));

const FOOTER =
	"_Written by shorts-studio (note export). Edits here are replaced: link to this note from your own._";

/** The frontmatter's keys and values, in the order they're written. */
const propertiesOf = (
	row: ReportRow,
	syncedAt: string,
): ReadonlyArray<readonly [string, unknown]> => [
	[MARKER_KEY, MARKER_VALUE],
	["post", row.post],
	...(row.title === undefined ? [] : [["title", row.title] as const]),
	["stage", row.stage],
	["created", row.created],
	["experiments", row.experiments],
	...(row.hook === undefined ? [] : [["hook", row.hook] as const]),
	["attempts", row.attempts],
	["spent-usd", row.spentUsd],
	...URL_PLATFORMS.flatMap((platform) => {
		const url = row.urls[platform];
		return url === undefined ? [] : [[platform, url] as const];
	}),
	...URL_PLATFORMS.flatMap((platform) => {
		const label = row.aiLabels[platform];
		return label === undefined ? [] : [[`${platform}-ai-label`, label] as const];
	}),
	...(row.lengthSec === undefined ? [] : [["length-sec", row.lengthSec] as const]),
	["beats", row.beats],
	["models", row.models],
	...URL_PLATFORMS.flatMap((platform) => readingProperties(row, platform)),
	["synced", syncedAt],
];

/** A platform's latest reading, when it has one: its day, its age, and the numbers it holds. */
const readingProperties = (
	row: ReportRow,
	platform: Platform,
): ReadonlyArray<readonly [string, unknown]> => {
	const reading = row.stats[platform];
	if (reading === undefined) return [];
	return [
		[`${platform}-read`, reading.day],
		...(reading.daysAfter === undefined
			? []
			: [[`${platform}-days-after`, reading.daysAfter] as const]),
		...METRICS.flatMap((metric) => {
			const value = reading[metric];
			const key = `${platform}-${METRIC_COLUMN[metric].replaceAll("_", "-")}`;
			return value === undefined ? [] : [[key, value] as const];
		}),
	];
};

export const noteOf = (row: ReportRow, post: Post, syncedAt: string): string => {
	const frontmatter = propertiesOf(row, syncedAt)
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
