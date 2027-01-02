import type { Post } from "@shorts-studio/manifest";
import { Result } from "effect";
import { parse as parseYaml } from "effect/encoding/Yaml";
import { describe, expect, it } from "vitest";
import { isGenerated, noteOf, withoutSyncTime } from "./note.ts";
import type { ReportRow } from "./report.ts";

const post: Post = {
	manifestVersion: 1,
	slug: "2026-12-05-paris",
	createdAt: "2026-12-05T09:00:00.000Z",
	revision: 3,
	copy: { tiktok: { description: "The whole day.", hashtags: ["travel"] } },
};

const row: ReportRow = {
	what: "video",
	post: "2026-12-05-paris",
	title: "Paris on a budget",
	created: "2026-12-05T09:00:00.000Z",
	stage: "posted",
	experiments: ["question-hook"],
	hook: "Paris for 40 euros?",
	attempts: 9,
	spentUsd: 0.42,
	urls: { tiktok: "https://tiktok.com/@a/video/1" },
	aiLabels: { tiktok: "on" },
	lengthSec: 31.5,
	beats: 8,
	models: ["flux-schnell"],
	stats: { tiktok: { day: "2026-12-08", daysAfter: 3, views: 1200, completedPct: 28 } },
};

const SYNCED = "2026-12-05T18:02:00.000Z";

/** The note's frontmatter, as a notes app reads it. */
const propertiesOf = (text: string) => Result.getOrThrow(parseYaml(text.split("---\n")[1] ?? ""));

describe("noteOf", () => {
	it("should write the row as frontmatter a notes app reads, then the copy", () => {
		// GIVEN a posted post's row, its TikTok AI label on and a TikTok reading, and its TikTok copy
		// WHEN its note is written
		const note = noteOf([row], post, SYNCED);

		// THEN the frontmatter reads back as the row's facts, with the marker first
		expect(propertiesOf(note)).toEqual({
			"shorts-studio": "generated",
			post: "2026-12-05-paris",
			title: "Paris on a budget",
			stage: "posted",
			created: "2026-12-05T09:00:00.000Z",
			experiments: ["question-hook"],
			hook: "Paris for 40 euros?",
			attempts: 9,
			"spent-usd": 0.42,
			tiktok: "https://tiktok.com/@a/video/1",
			"tiktok-ai-label": "on",
			"length-sec": 31.5,
			beats: 8,
			models: ["flux-schnell"],
			"tiktok-read": "2026-12-08",
			"tiktok-days-after": 3,
			"tiktok-views": 1200,
			"tiktok-completed-pct": 28,
			synced: SYNCED,
		});
		// AND the body has the title, the copy, and says edits are replaced
		expect(note).toContain("# Paris on a budget\n");
		expect(note).toContain("## TikTok");
		expect(note).toContain("The whole day.\n\n#travel");
		expect(note).toContain("Edits here are replaced");
	});

	it("should name a posted carousel's properties apart from the video's", () => {
		// GIVEN a video and a carousel, both on TikTok
		const carousel: ReportRow = {
			...row,
			what: "carousel",
			slides: 7,
			urls: { tiktok: "https://tiktok.com/@a/photo/2" },
			aiLabels: { tiktok: "off" },
			stats: { tiktok: { day: "2026-12-08", saves: 40 } },
		};

		// WHEN the note is written
		const properties = propertiesOf(noteOf([row, carousel], post, SYNCED));

		// THEN each has its own address, label and numbers
		expect(properties).toMatchObject({
			tiktok: "https://tiktok.com/@a/video/1",
			"tiktok-ai-label": "on",
			"tiktok-views": 1200,
			"tiktok-carousel": "https://tiktok.com/@a/photo/2",
			"tiktok-carousel-ai-label": "off",
			"tiktok-carousel-saves": 40,
			slides: 7,
		});
	});

	it("should keep a URL with a line break and a # inside its own value", () => {
		// GIVEN a URL that tries to add a key and start a comment
		const tricky: ReportRow = { ...row, urls: { tiktok: "https://a.com/x\npost: other #frag" } };

		// WHEN the note is written
		const properties = propertiesOf(noteOf([tricky], post, SYNCED));

		// THEN the URL is one value, and the post is still this one
		expect(properties).toMatchObject({
			post: "2026-12-05-paris",
			tiktok: "https://a.com/x\npost: other #frag",
		});
	});
});

describe("isGenerated", () => {
	it("should know its own notes, even after a notes app rewrote their properties", () => {
		// GIVEN a note as written, and one a notes app rewrote without quotes and with CRLF
		const written = noteOf([row], post, SYNCED);
		const rewritten =
			"﻿---\r\npost: 2026-12-05-paris\r\nshorts-studio: generated\r\n---\r\n# Paris\r\n";

		// WHEN each is checked
		// THEN both are shorts-studio's
		expect(isGenerated(written)).toBe(true);
		expect(isGenerated(rewritten)).toBe(true);
	});

	it.each([
		["a note with no frontmatter", "# My note\n\nshorts-studio: generated\n"],
		["a note whose frontmatter has no marker", "---\ntags: [travel]\n---\n# Mine\n"],
		["a note that starts with a rule and never closes it", "---\nshorts-studio: generated\n"],
		["empty frontmatter", "---\n---\n# Mine\n"],
		["frontmatter that isn't YAML", "---\nshorts-studio: [generated\n---\n"],
		["a marker with another value", "---\nshorts-studio: mine\n---\n"],
	])("should not take %s for its own", (_, text) => {
		// GIVEN the user's own note
		// WHEN it's checked
		// THEN it isn't shorts-studio's
		expect(isGenerated(text)).toBe(false);
	});

	it("should accept frontmatter closed by ...", () => {
		// GIVEN frontmatter closed by YAML's end-of-document marker
		// WHEN it's checked
		// THEN the marker is found
		expect(isGenerated("---\nshorts-studio: generated\n...\n# Note\n")).toBe(true);
	});
});

describe("withoutSyncTime", () => {
	it("should tell notes apart only by what changed besides the sync time", () => {
		// GIVEN the same note written at two times, and one with a new stage
		const first = noteOf([row], post, SYNCED);
		const later = noteOf([row], post, "2026-12-06T08:00:00.000Z");
		const archived = noteOf([{ ...row, stage: "archived" }], post, SYNCED);

		// WHEN they're compared without the sync time
		// THEN only the stage counts as a change
		expect(withoutSyncTime(later)).toBe(withoutSyncTime(first));
		expect(withoutSyncTime(archived)).not.toBe(withoutSyncTime(first));
	});
});
