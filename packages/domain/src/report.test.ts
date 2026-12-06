import { describe, expect, it } from "vitest";
import type { Post } from "./post.ts";
import { type PostFacts, type ReportRow, reportRowOf, toCsv, toMarkdownTable } from "./report.ts";

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-05-paris",
	createdAt: "2026-12-05T09:00:00.000Z",
	revision: 3,
	...fields,
});

const facts: PostFacts = {
	stage: "posted",
	experiments: ["question-hook"],
	attempts: 9,
	spentUsd: 0.12345,
};

const row = (fields: Partial<ReportRow> = {}): ReportRow => ({
	post: "2026-12-05-paris",
	created: "2026-12-05T09:00:00.000Z",
	stage: "posted",
	experiments: [],
	attempts: 0,
	spentUsd: 0,
	urls: {},
	aiLabels: {},
	...fields,
});

describe("reportRowOf", () => {
	it("should take the title, hook, URLs and AI labels from the post, and the rest from its facts", () => {
		// GIVEN a post with a title, a hook and two published platforms, TikTok's AI label on and
		// Instagram's recorded before labels were
		const given = post({
			brief: { title: "Paris on a budget" },
			script: { file: "script.md", hash: "s", hook: "Paris for 40 euros?" },
			published: [
				{
					platform: "tiktok",
					url: "https://tiktok.com/@a/video/1",
					at: "2026-12-05T18:00:00Z",
					aiLabel: "on",
				},
				{ platform: "instagram", url: "https://instagram.com/p/x", at: "2026-12-05T18:01:00Z" },
			],
		});

		// WHEN its row is made
		// THEN it holds each fact, the spend rounded to a hundredth of a cent
		expect(reportRowOf(given, facts)).toEqual({
			post: "2026-12-05-paris",
			title: "Paris on a budget",
			created: "2026-12-05T09:00:00.000Z",
			stage: "posted",
			experiments: ["question-hook"],
			hook: "Paris for 40 euros?",
			attempts: 9,
			spentUsd: 0.1235,
			urls: { tiktok: "https://tiktok.com/@a/video/1", instagram: "https://instagram.com/p/x" },
			aiLabels: { tiktok: "on" },
		});
	});
});

describe("toCsv", () => {
	it("should quote a cell with a comma, a quote or a line break, as RFC 4180 does", () => {
		// GIVEN a row whose hook has a comma and quotes, and whose title has a line break
		const rows = [row({ hook: 'Paris, for "40" euros?', title: "Two\nlines" })];

		// WHEN it's written as CSV
		const [header, line] = toCsv(rows).split("\r\n");

		// THEN the header names every column, and each tricky cell is one quoted cell
		expect(header).toBe(
			"post,title,created,stage,experiments,hook,attempts,spent_usd,instagram,tiktok,youtube,other,instagram_ai_label,tiktok_ai_label,youtube_ai_label,other_ai_label",
		);
		// (a quoted line break stays inside its cell; records end with CRLF)
		expect(line).toBe(
			'2026-12-05-paris,"Two\nlines",2026-12-05T09:00:00.000Z,posted,,"Paris, for ""40"" euros?",0,0,,,,,,,,',
		);
	});

	it("should keep a hook that starts like a formula as text", () => {
		// GIVEN a hook that a spreadsheet would read as a formula
		// WHEN it's written as CSV
		const [, line] = toCsv([row({ hook: "-5 euros a day" })]).split("\r\n");

		// THEN it starts with ' so the spreadsheet shows it as text
		expect(line).toContain(",'-5 euros a day,");
	});

	it("should write only the header for no posts", () => {
		// GIVEN no rows
		// WHEN they're written as CSV
		// THEN there's the header line alone
		expect(
			toCsv([])
				.split("\r\n")
				.filter((line) => line !== ""),
		).toHaveLength(1);
	});
});

describe("toMarkdownTable", () => {
	it("should keep a pipe and a line break inside their cell", () => {
		// GIVEN a row whose hook has a pipe and a line break
		const table = toMarkdownTable([row({ hook: "A | B\nC", experiments: ["x", "y"] })]);

		// WHEN it's written as a Markdown table
		const lines = table.trimEnd().split("\n");

		// THEN the table has a header, a rule and one row, the pipe escaped
		expect(lines).toHaveLength(3);
		expect(lines[2]).toContain("A \\| B C");
		expect(lines[2]).toContain("| x; y |");
	});
});
