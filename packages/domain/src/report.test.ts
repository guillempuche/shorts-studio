import type { Post } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import {
	countedOnce,
	metricOf,
	type PostFacts,
	type ReportRow,
	reportRowsOf,
	sortRows,
	toCsv,
	toMarkdownTable,
} from "./report.ts";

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
	daysAfter: { tiktok: 6 },
	carouselDaysAfter: {},
};

const row = (fields: Partial<ReportRow> = {}): ReportRow => ({
	what: "video",
	post: "2026-12-05-paris",
	created: "2026-12-05T09:00:00.000Z",
	stage: "posted",
	experiments: [],
	attempts: 0,
	spentUsd: 0,
	urls: {},
	aiLabels: {},
	beats: 0,
	models: [],
	stats: {},
	...fields,
});

describe("reportRowsOf", () => {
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
		expect(reportRowsOf(given, facts)).toEqual([
			{
				what: "video",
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
				beats: 0,
				models: [],
				stats: {},
			},
		]);
	});

	it("should take the published length, the beats, their models and each platform's latest reading", () => {
		// GIVEN a final video of 31.5 s, three beats (a generated image, an imported one, an AI clip),
		// and TikTok read twice
		const image = (source: "generated" | "imported", model: string) => ({
			file: "images/a.jpg",
			hash: "h",
			inputHash: "i",
			provider: "fal",
			model,
			seed: 1,
			source,
		});
		const beat = (index: number) => ({ index, start: index, end: index + 1, text: "" });
		const clip = {
			file: "clips/b2.mp4",
			hash: "c",
			sourceHash: "s",
			source: "b2.mp4",
			from: 0,
			frames: 30,
			hasSound: false,
			focus: { x: 0.5, y: 0.5 },
			sound: "mute",
			origin: "ai",
			ai: {
				provider: "fal",
				model: "kling",
				prompt: "",
				image: "h",
				attempt: "a",
				askedSec: 5,
				inputHash: "i",
			},
		} as const;
		const given = post({
			draft: { file: "draft.mp4", hash: "d", inputHash: "i", rendererVersion: 1, durationSec: 30 },
			final: { file: "final.mp4", hash: "f", at: "2026-12-05T17:00:00Z", durationSec: 31.5 },
			beats: {
				inputHash: "b",
				items: [
					{ ...beat(0), image: image("generated", "flux-schnell") },
					{ ...beat(1), image: image("imported", "none") },
					{ ...beat(2), image: image("generated", "flux-schnell"), clip },
				],
			},
			published: [
				{
					platform: "tiktok",
					url: "https://tiktok.com/@a/video/1",
					at: "2026-12-05T18:00:00Z",
					stats: [
						{ day: "2026-12-11", views: 1200 },
						{ day: "2026-12-06", views: 300, likes: 20 },
					],
				},
			],
		});

		// WHEN its row is made
		const [made] = reportRowsOf(given, facts);

		// THEN the final's length counts, the imported image has no model, the clip's model shows,
		// and TikTok's latest reading carries its age
		expect(made.lengthSec).toBe(31.5);
		expect(made.beats).toBe(3);
		expect(made.models).toEqual(["flux-schnell", "kling"]);
		expect(made.stats).toEqual({ tiktok: { day: "2026-12-11", daysAfter: 6, views: 1200 } });
	});

	it("should give a carousel-only post no length, no beats and no models", () => {
		// GIVEN a post with neither beats nor a draft
		// WHEN its row is made
		const [made] = reportRowsOf(post(), facts);

		// THEN it has none of them
		expect(made.lengthSec).toBeUndefined();
		expect(made.beats).toBe(0);
		expect(made.models).toEqual([]);
	});
});

describe("metricOf and sortRows", () => {
	const read = (views: number | undefined, completedPct?: number) => ({
		day: "2026-12-10",
		daysAfter: 5,
		...(views === undefined ? {} : { views }),
		...(completedPct === undefined ? {} : { completedPct }),
	});

	it("should sum a count over the platforms that have it, and give a rate only per platform", () => {
		// GIVEN a row read on TikTok and Instagram, YouTube without views
		const given = row({
			stats: { tiktok: read(1000, 30), instagram: read(200, 50), youtube: read(undefined, 10) },
		});

		// WHEN views and a rate are taken, the rate without and with a platform
		const views = metricOf(given, "views");
		const rateSummed = metricOf(given, "completedPct");
		const rateOnInstagram = metricOf(given, "completedPct", "instagram");
		const viewsUnread = metricOf(row(), "views");

		// THEN views add up, a rate needs its platform
		expect(views).toBe(1200);
		expect(rateSummed).toBeUndefined();
		expect(rateOnInstagram).toBe(50);
		expect(viewsUnread).toBeUndefined();
	});

	it("should put the highest first, keep ties in order, and the rows without the number last", () => {
		// GIVEN four rows, newest first: no numbers, 500 views, 900 views, 500 views
		const rows = [
			row({ post: "d-none" }),
			row({ post: "c-500", stats: { tiktok: read(500) } }),
			row({ post: "b-900", stats: { tiktok: read(900) } }),
			row({ post: "a-500", stats: { instagram: read(500) } }),
		];

		// WHEN they're sorted by views
		const sorted = sortRows(rows, "views").map((each) => each.post);

		// THEN 900 comes first, the two 500s keep their order, and the one without views is last
		expect(sorted).toEqual(["b-900", "c-500", "a-500", "d-none"]);
	});
});

describe("toCsv", () => {
	it("should quote a cell with a comma, a quote or a line break, as RFC 4180 does", () => {
		// GIVEN a row whose hook has a comma and quotes, and whose title has a line break
		const rows = [row({ hook: 'Paris, for "40" euros?', title: "Two\nlines" })];

		// WHEN it's written as CSV
		const [header, line] = toCsv(rows).split("\r\n");

		// THEN the header names every column, and each tricky cell is one quoted cell
		expect(header).toMatch(
			/^post,title,created,stage,experiments,hook,attempts,spent_usd,instagram,tiktok,youtube,other,instagram_ai_label,tiktok_ai_label,youtube_ai_label,other_ai_label,length_sec,beats,models,instagram_read,instagram_days_after,instagram_views,/u,
		);
		// (a quoted line break stays inside its cell; records end with CRLF)
		expect(line).toMatch(
			/^2026-12-05-paris,"Two\nlines",2026-12-05T09:00:00.000Z,posted,,"Paris, for ""40"" euros\?",0,0,,,,,,,,,,0,,/u,
		);
	});

	it("should give each platform a column for its reading's day, age and every number", () => {
		// GIVEN a row with an Instagram reading
		const rows = [
			row({
				stats: { instagram: { day: "2026-12-10", daysAfter: 5, views: 800, stayedPct: 71.5 } },
			}),
		];

		// WHEN it's written as CSV
		const [header = "", line = ""] = toCsv(rows).split("\r\n");
		const cells = Object.fromEntries(
			header.split(",").map((name, i) => [name, line.split(",")[i]]),
		);

		// THEN each Instagram number has its column, and the ones not read are empty
		expect(cells).toMatchObject({
			instagram_read: "2026-12-10",
			instagram_days_after: "5",
			instagram_views: "800",
			instagram_likes: "",
			instagram_avg_watch_sec: "",
			instagram_completed_pct: "",
			instagram_stayed_pct: "71.5",
			tiktok_views: "",
		});
		// 19 columns on how it was made, then per platform its day, its age and the 9 numbers,
		// then whose row it is and its slides.
		expect(header.split(",")).toHaveLength(19 + 4 * 11 + 2);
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

	it("should sum the counts over platforms, or show one platform's reading", () => {
		// GIVEN a row read on TikTok and Instagram
		const given = row({
			stats: {
				tiktok: { day: "2026-12-10", daysAfter: 5, views: 1000, completedPct: 30 },
				instagram: { day: "2026-12-09", daysAfter: 4, views: 200 },
			},
		});

		// WHEN it's a Markdown table, then one for TikTok
		const summed = toMarkdownTable([given]);
		const tiktok = toMarkdownTable([given], "tiktok");
		const headerOf = (table: string) => table.split("\n")[0] ?? "";
		// Line 0 is the header, line 1 the `---` row, line 2 the one post's row.
		const cellUnder = (table: string, header: string) => {
			const lines = table.split("\n");
			const index = (lines[0] ?? "").split(" | ").indexOf(header);
			return (lines[2] ?? "").split(" | ")[index];
		};

		// THEN the first has the summed views and no rates, the second TikTok's numbers
		expect(headerOf(summed)).toContain("| views | likes | comments | shares | saves | follows |");
		expect(headerOf(summed)).not.toContain("completed_pct");
		expect(cellUnder(summed, "views")).toBe("1200");
		expect(headerOf(tiktok)).toContain("tiktok_completed_pct");
		expect(cellUnder(tiktok, "tiktok_completed_pct")).toBe("30");
	});
});

describe("a carousel's row", () => {
	const posted = {
		platform: "instagram",
		url: "https://instagram.com/p/c",
		at: "2026-12-05T18:00:00Z",
		render: "r1",
		slides: 7,
		hook: "Three quiet mornings",
		stats: [{ day: "2026-12-07", saves: 40 }],
	} as const;

	it("should stand beside the video's, with only its own facts", () => {
		// GIVEN a video on TikTok and a carousel on Instagram in one post
		const given = post({
			script: { file: "script.md", hash: "s", hook: "The video's hook" },
			published: [{ platform: "tiktok", url: "https://t/1", at: "2026-12-05T18:00:00Z" }],
			publishedCarousels: [posted],
		});

		// WHEN its rows are made
		const [video, carousel] = reportRowsOf(given, {
			...facts,
			carouselDaysAfter: { instagram: 2 },
		});

		// THEN neither holds the other's address, hook or numbers
		expect(video).toMatchObject({ what: "video", hook: "The video's hook", stats: {} });
		expect(video.urls).toEqual({ tiktok: "https://t/1" });
		expect(carousel).toMatchObject({
			what: "carousel",
			hook: "Three quiet mornings",
			slides: 7,
			urls: { instagram: "https://instagram.com/p/c" },
			stats: { instagram: { day: "2026-12-07", daysAfter: 2, saves: 40 } },
		});
		expect(carousel?.beats).toBeUndefined();
	});

	it("should be the only one for a post that's only a carousel, posted or not", () => {
		// GIVEN a carousel not posted yet
		const given = post({ carousel: { platforms: ["tiktok"], slides: [] } });

		// WHEN its rows are made
		// THEN there's one, the carousel's
		expect(reportRowsOf(given, facts).map((made) => made.what)).toEqual(["carousel"]);
	});

	it("should count a post's spend once, on whichever of its rows is listed", () => {
		// GIVEN a post's two rows
		const rows = [
			row({ attempts: 9, spentUsd: 2 }),
			row({ what: "carousel", attempts: 9, spentUsd: 2 }),
		];

		// WHEN both are listed, then only the carousel's
		// THEN the spend adds up to the post's each time
		expect(countedOnce(rows).map((made) => made.spentUsd)).toEqual([2, undefined]);
		expect(countedOnce(rows.slice(1)).map((made) => made.spentUsd)).toEqual([2]);
	});

	it("should add its CSV columns after the ones there were", () => {
		// GIVEN a carousel's row
		// WHEN it's written as CSV
		const [header, cells] = toCsv([row({ what: "carousel", slides: 7 })]).split("\r\n");

		// THEN the new columns come last, and the post's stays first
		expect(header?.startsWith("post,title,created,stage")).toBe(true);
		expect(header?.endsWith("other_stayed_pct,what,slides")).toBe(true);
		expect(cells?.endsWith(",carousel,7")).toBe(true);
	});
});
