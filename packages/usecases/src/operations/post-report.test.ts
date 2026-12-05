import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HistoryLine } from "@shorts-studio/domain/attempts";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { sharedHistory } from "../test/history.ts";
import { seedPost } from "../test/posts.ts";
import { postReport } from "./post-report.ts";

const MODE = { dryRun: false, confirmed: true } as const;

const NO_FILTERS = {
	stage: undefined,
	day: undefined,
	since: undefined,
	experiment: undefined,
	format: undefined,
	out: undefined,
	force: false,
} as const;

const report = (ctx: Context, fields: Partial<Parameters<typeof postReport.run>[0]> = {}) =>
	postReport.run({ ...NO_FILTERS, ...fields }, ctx, MODE);

/** One attempt on `slug` tagged with `experiment`. */
const triedWith = (ctx: Context, slug: string, experiment: string) => {
	const line: HistoryLine = {
		type: "attempt",
		id: `${slug.slice(-4)}00000000`,
		at: "2026-12-05T10:00:00.000Z",
		job: "image",
		beat: 0,
		source: "generated",
		provider: "fal",
		model: "flux-schnell",
		seed: 1,
		usd: 0.003,
		ledgerId: "l",
		file: "images/a.jpg",
		hash: "h",
		inputHash: "i",
		experiment,
	};
	sharedHistory.lines.set(postDir(ctx, slug), [line]);
};

/** Three posts: two on 5 December (one in an experiment, one archived), one on 4 December. */
const threePosts = async (ctx: Context) => {
	await seedPost(ctx, "2026-12-04-older", {
		script: { file: "script.md", hash: "s", hook: "Old" },
	});
	await seedPost(ctx, "2026-12-05-paris", {
		script: { file: "script.md", hash: "s", hook: "Paris, for 40 euros?" },
		published: [
			{ platform: "tiktok", url: "https://tiktok.com/@a/video/1", at: "2026-12-05T18:00:00Z" },
		],
	});
	await seedPost(ctx, "2026-12-05-gone", { archivedAt: "2026-12-05T20:00:00.000Z" });
	triedWith(ctx, "2026-12-05-paris", "question-hook");
};

describe("post report", () => {
	it("should list every post but the archived ones, newest first, as a Markdown table", async () => {
		// GIVEN three posts, one of them archived
		const ctx = testContext();
		await threePosts(ctx);

		// WHEN the report runs with no filters
		const result = await run(report(ctx));

		// THEN the two posts not archived are rows, and the text is a Markdown table
		expect(result.rows.map((row) => row.post)).toEqual(["2026-12-05-paris", "2026-12-04-older"]);
		expect(result.format).toBe("md");
		expect(result.text).toContain("| post | title | created | stage |");
	});

	it("should filter by day, by a first day, by stage and by experiment", async () => {
		// GIVEN three posts
		const ctx = testContext();
		await threePosts(ctx);

		// WHEN the report is filtered each way
		const slugs = async (fields: Partial<Parameters<typeof postReport.run>[0]>) =>
			(await run(report(ctx, fields))).rows.map((row) => row.post);

		// THEN each keeps only the posts it names
		expect(await slugs({ day: "2026-12-04" })).toEqual(["2026-12-04-older"]);
		expect(await slugs({ since: "2026-12-05" })).toEqual(["2026-12-05-paris"]);
		expect(await slugs({ stage: "archived" })).toEqual(["2026-12-05-gone"]);
		expect(await slugs({ experiment: "question-hook" })).toEqual(["2026-12-05-paris"]);
	});

	it("should write CSV to a file, a hook with a comma in one quoted cell", async () => {
		// GIVEN three posts, and a folder for the report
		const ctx = testContext();
		await threePosts(ctx);
		const dir = join(ctx.paths.data, "reports");
		mkdirSync(dir, { recursive: true });
		const out = join(dir, "posts.csv");

		// WHEN the report is written as CSV
		const result = await run(report(ctx, { format: "csv", out }));

		// THEN the file holds the rows, and the result names it instead of carrying the text
		const csv = readFileSync(out, "utf8");
		expect(csv).toContain('"Paris, for 40 euros?"');
		expect(csv).toContain("https://tiktok.com/@a/video/1");
		expect(result.file).toBe(out);
		expect(result.text).toBeUndefined();
	});

	it("should leave a file already there, and replace it only with force", async () => {
		// GIVEN a post, and a file of the user's at the report's path
		const ctx = testContext();
		await threePosts(ctx);
		const dir = join(ctx.paths.data, "reports");
		mkdirSync(dir, { recursive: true });
		const out = join(dir, "notes.txt");
		writeFileSync(out, "the user's own file");

		// WHEN the report is written there, without and then with force
		const error = await runFailure(report(ctx, { format: "csv", out }));
		const kept = readFileSync(out, "utf8");
		await run(report(ctx, { format: "csv", out, force: true }));

		// THEN the first refuses with conflict and leaves the file, the second replaces it
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("--force");
		expect(kept).toBe("the user's own file");
		expect(readFileSync(out, "utf8")).toContain("post,title,created");
	});

	it("should give JSON that reads back as the rows", async () => {
		// GIVEN three posts
		const ctx = testContext();
		await threePosts(ctx);

		// WHEN the report is JSON
		const result = await run(report(ctx, { format: "json" }));

		// THEN its text parses back to the rows
		expect(JSON.parse(result.text ?? "")).toEqual(result.rows);
	});

	it("should give an empty report when no post matches", async () => {
		// GIVEN three posts
		const ctx = testContext();
		await threePosts(ctx);

		// WHEN the report asks for a day with none
		const result = await run(report(ctx, { day: "2026-01-01", format: "csv" }));

		// THEN there are no rows, and the CSV is its header alone
		expect(result.rows).toEqual([]);
		expect(result.text?.trim().split("\r\n")).toHaveLength(1);
	});

	it("should refuse a day that doesn't exist", async () => {
		// GIVEN a post
		const ctx = testContext();
		await threePosts(ctx);

		// WHEN the report asks from 30 February
		const error = await runFailure(report(ctx, { since: "2026-02-30" }));

		// THEN it's a usage error naming the flag
		expect(error.code).toBe("usage");
		expect(error.message).toContain("--since");
	});

	it("should fail naming the file when the folder to write in isn't there", async () => {
		// GIVEN a post, and a report file in a folder that doesn't exist
		const ctx = testContext();
		await threePosts(ctx);

		// WHEN the report is written there
		const error = await runFailure(
			report(ctx, { out: join(ctx.paths.data, "nowhere", "posts.csv") }),
		);

		// THEN it fails, naming the file
		expect(error.code).toBe("failed");
		expect(error.fix).toContain("posts.csv");
	});
});
