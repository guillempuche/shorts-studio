import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@shorts-studio/manifest";
import { COPY_FILE, postDir, readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { run, runFailure } from "../test/fakes.ts";
import { seedPost, seedUpToDate, withDraft } from "../test/posts.ts";
import { copySet } from "./copy.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-12-05-copy";
const MODE = { dryRun: false, confirmed: true } as const;

const NO_FLAGS = {
	copy: undefined,
	from: undefined,
	platform: undefined,
	hook: undefined,
	title: undefined,
	description: undefined,
	hashtags: undefined,
	cta: undefined,
} as const;

const setCopy = (ctx: Context, fields: Partial<Parameters<typeof copySet.run>[0]>) =>
	copySet.run({ post: SLUG, ...NO_FLAGS, ...fields }, ctx, MODE);

const copyOf = async (ctx: Context) => (await Effect.runPromise(readPost(ctx, SLUG))).copy;

const copyFile = (ctx: Context) => join(postDir(ctx, SLUG), COPY_FILE);

/** The agent's copy, written to a JSON file outside the posts folder. */
const copyJson = (ctx: Context, copy: unknown): string => {
	mkdirSync(ctx.paths.data, { recursive: true });
	const file = join(ctx.paths.data, "copy.json");
	writeFileSync(file, JSON.stringify(copy));
	return file;
};

describe("copy set", () => {
	it("should save one platform's fields from flags and write copy.md", async () => {
		// GIVEN a new post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN TikTok's copy is set by flags, hashtags with and without #
		const result = await run(
			setCopy(ctx, {
				platform: "tiktok",
				hook: "Paris for 40 euros?",
				description: "  The whole day, priced.  ",
				hashtags: "#travel, budget,Travel",
				cta: "Save it for your trip.",
			}),
		);

		// THEN the fields are saved, trimmed, hashtags without # and without the repeat
		expect(await copyOf(ctx)).toEqual({
			tiktok: {
				hook: "Paris for 40 euros?",
				description: "The whole day, priced.",
				hashtags: ["travel", "budget"],
				cta: "Save it for your trip.",
			},
		});
		expect(result.platforms).toEqual(["tiktok"]);
		expect(result.warnings).toEqual([]);
		// AND copy.md holds the text as it's pasted
		expect(readFileSync(copyFile(ctx), "utf8")).toContain(
			"The whole day, priced.\n\nSave it for your trip.\n\n#travel #budget",
		);
	});

	it("should keep fields left out and remove fields given empty", async () => {
		// GIVEN a post with TikTok copy
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			copy: { tiktok: { description: "Day one.", hashtags: ["travel"], cta: "Follow" } },
		});

		// WHEN only the call to action is set, to nothing, and the hashtags to none
		await run(setCopy(ctx, { platform: "tiktok", cta: "", hashtags: "" }));

		// THEN the description stays, and the other two are gone
		expect(await copyOf(ctx)).toEqual({ tiktok: { description: "Day one." } });
	});

	it("should drop a platform, and copy.md, once nothing is left", async () => {
		// GIVEN a post with only a YouTube title, and its copy.md
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		await run(setCopy(ctx, { platform: "youtube", title: "Paris for 40 euros" }));

		// WHEN the title is removed
		const result = await run(setCopy(ctx, { platform: "youtube", title: "" }));

		// THEN the post has no copy, and no copy.md
		expect(await copyOf(ctx)).toBeUndefined();
		expect(existsSync(copyFile(ctx))).toBe(false);
		expect(result.platforms).toEqual([]);
	});

	it("should set several platforms at once from --copy", async () => {
		// GIVEN a post with Instagram copy
		const ctx = testContext();
		await seedPost(ctx, SLUG, { copy: { instagram: { cta: "Link in bio" } } });

		// WHEN TikTok and YouTube are set inline
		await run(
			setCopy(ctx, {
				copy: {
					tiktok: { hashtags: ["#travel"] },
					youtube: { title: "Paris", description: "How." },
				},
			}),
		);

		// THEN all three platforms have copy
		expect(await copyOf(ctx)).toEqual({
			instagram: { cta: "Link in bio" },
			tiktok: { hashtags: ["travel"] },
			youtube: { title: "Paris", description: "How." },
		});
	});

	it("should read the same JSON from a file", async () => {
		// GIVEN a post, and the copy written to a file outside the posts folder
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const file = copyJson(ctx, { instagram: { hook: "Paris?" } });

		// WHEN the copy is set from the file
		await run(setCopy(ctx, { from: file }));

		// THEN it's saved
		expect(await copyOf(ctx)).toEqual({ instagram: { hook: "Paris?" } });
	});

	it("should refuse a file whose copy gives Instagram a title", async () => {
		// GIVEN a file with a title under instagram
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const file = copyJson(ctx, { instagram: { title: "Paris" } });

		// WHEN the copy is set from it
		const error = await runFailure(setCopy(ctx, { from: file }));

		// THEN it's a usage error naming the field, and nothing is saved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("title");
		expect(await copyOf(ctx)).toBeUndefined();
	});

	it("should save copy over a platform's limits, with a warning", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN Instagram gets six hashtags
		const result = await run(setCopy(ctx, { platform: "instagram", hashtags: "a,b,c,d,e,f" }));

		// THEN all six are saved, and the result warns
		expect((await copyOf(ctx))?.instagram?.hashtags).toHaveLength(6);
		expect(result.warnings).toEqual(["Instagram gets 6 hashtags; it uses at most 5."]);
	});

	it("should refuse hashtags pasted with spaces, showing them comma-separated", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN two hashtags come as one, separated by a space
		const error = await runFailure(
			setCopy(ctx, { platform: "tiktok", hashtags: "#travel #budget" }),
		);

		// THEN it's a usage error whose fix separates them with commas, and nothing is saved
		expect(error.code).toBe("usage");
		expect(error.fix).toContain('--hashtags "travel,budget"');
		expect(await copyOf(ctx)).toBeUndefined();
	});

	it("should give the fix for bad hashtags in the JSON shape they came in", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN --copy gives a hashtag with punctuation
		const error = await runFailure(setCopy(ctx, { copy: { tiktok: { hashtags: ["rock&roll"] } } }));

		// THEN the fix splits it into words, as JSON, not as a flag
		expect(error.code).toBe("usage");
		expect(error.fix).toContain('"hashtags": ["rock","roll"]');
		expect(error.fix).not.toContain("--hashtags");
	});

	it.each([
		["two shapes at once", { copy: { tiktok: { cta: "x" } }, platform: "tiktok" as const }],
		["a platform with no field", { platform: "tiktok" as const }],
		["a field with no platform", { cta: "x" }],
		["nothing at all", {}],
		["a title on TikTok", { platform: "tiktok" as const, title: "Paris" }],
	])("should refuse %s with a usage error", async (_, fields) => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN copy set gets those flags
		const error = await runFailure(setCopy(ctx, fields));

		// THEN it's a usage error and nothing is saved
		expect(error.code).toBe("usage");
		expect(await copyOf(ctx)).toBeUndefined();
	});

	it("should leave an approved draft approved", async () => {
		// GIVEN a post whose draft the user approved
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			review: { decision: "approve", at: "2026-12-05T20:00:00.000Z", draftHash: "d1" },
		});

		// WHEN its TikTok description changes
		const result = await run(setCopy(ctx, { platform: "tiktok", description: "New words." }));

		// THEN the next step is still the export of the approved draft
		expect(result.nextSteps.map((step) => step.tool)).toContain("capcut_export");
	});
});

describe("post show", () => {
	it("should show each platform's hook, caption length and warnings", async () => {
		// GIVEN a post with Instagram copy that has six hashtags
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			copy: { instagram: { hook: "Paris?", hashtags: ["a", "b", "c", "d", "e", "f"] } },
		});

		// WHEN it's shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN the result carries the warning, and the text shows the copy and the warning
		expect(shown.copyWarnings).toEqual(["Instagram gets 6 hashtags; it uses at most 5."]);
		const text = postShow.render?.(shown) ?? "";
		expect(text).toContain('instagram copy: hook "Paris?", caption 17 characters');
		expect(text).toContain("warning: Instagram gets 6 hashtags");
	});

	it("should name a YouTube title, and say when there's no caption", async () => {
		// GIVEN a post whose YouTube copy is only a title
		const ctx = testContext();
		await seedPost(ctx, SLUG, { copy: { youtube: { title: "A city for 40 a day" } } });

		// WHEN it's shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN its line names the title and says there's no caption
		expect(postShow.render?.(shown) ?? "").toContain(
			'youtube copy: title "A city for 40 a day", no hook, no caption',
		);
	});
});
