import type { ShortsError } from "@shorts-studio/kernel";
import type { SettingsIssue } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { brandFile } from "./brand-files.ts";
import { settingsRefusal } from "./ledger.ts";
import { contextForInput, contextForPage } from "./post-brand.ts";
import { fakeBrands } from "./test/brands.ts";
import { fakePorts, run, runFailure } from "./test/fakes.ts";
import { seedPost } from "./test/posts.ts";

const BROKEN_BRAND_JSON: SettingsIssue = {
	source: "/data/brand.json",
	risk: "brand",
	text: 'look.textSize: Expected a number, got "big"',
};

const BROKEN_CONFIG: SettingsIssue = {
	source: "/data/config.json",
	risk: "caps",
	text: "caps.dailyUsd: Expected a number",
};

const north = { brand: { imagePrompt: { suffix: "cold light" } } };

const withNorth = (profile: Parameters<typeof fakeBrands>[0] = { north }) =>
	fakePorts({ brands: fakeBrands(profile) });

describe("contextForInput", () => {
	it("should give a post made for a profile that profile's settings", async () => {
		// GIVEN a post made for north
		const ctx = testContext({ brand: { imagePrompt: { suffix: "default style" } } });
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });

		// WHEN a command runs on it
		const runCtx = await run(
			contextForInput("draft_render", { post: "2026-11-04-a" }, ctx),
			withNorth(),
		);

		// THEN it draws and prompts with north, not brand.json
		expect(runCtx.brand.imagePrompt?.suffix).toBe("cold light");
		expect(runCtx.brandProfile?.name).toBe("north");
	});

	it("should leave a post without a brand on brand.json", async () => {
		// GIVEN a post made before profiles, and one that doesn't exist yet
		const ctx = testContext({ brand: { imagePrompt: { suffix: "default style" } } });
		await seedPost(ctx, "2026-11-04-a");

		// WHEN commands run on them
		const onOld = await run(contextForInput("draft_render", { post: "2026-11-04-a" }, ctx));
		const onNew = await run(contextForInput("post_create", { post: "new-one" }, ctx));

		// THEN both use brand.json's context as it is
		expect(onOld).toBe(ctx);
		expect(onNew).toBe(ctx);
	});

	it("should swap brand.json's issues for the profile's, keeping the rest", async () => {
		// GIVEN a broken brand.json and config.json, and a north with an issue of its own
		const ctx = testContext({ settingsIssues: [BROKEN_BRAND_JSON, BROKEN_CONFIG] });
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });
		const northIssue: SettingsIssue = {
			source: "/data/brands/north/brand.json",
			risk: "brand",
			text: "imagePrompt.sufix isn't a setting; the closest is imagePrompt.suffix.",
		};

		// WHEN a command runs on north's post
		const runCtx = await run(
			contextForInput("image_generate", { post: "2026-11-04-a" }, ctx),
			withNorth({ north: { ...north, issues: [northIssue] } }),
		);

		// THEN brand.json's issue is gone, config.json's and north's stop spending
		expect(runCtx.settingsIssues).toEqual([BROKEN_CONFIG, northIssue]);
	});

	it("should fail not-found when the post's profile is gone", async () => {
		// GIVEN a post made for north, whose file was removed since
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });

		// WHEN a render runs on it
		const error = await runFailure(
			contextForInput("draft_render", { post: "2026-11-04-a" }, ctx),
			withNorth({}),
		);

		// THEN it's refused, saying to restore the file, for the user to do
		expect((error as ShortsError).code).toBe("not-found");
		expect((error as ShortsError).nextSteps).toEqual([
			expect.objectContaining({ by: "user", note: expect.stringContaining("restores") }),
		]);
	});

	it("should still let post show run on a post whose profile is gone, spending nothing", async () => {
		// GIVEN a post made for north, whose file was removed since
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });

		// WHEN post show runs on it
		const runCtx = await run(
			contextForInput("post_show", { post: "2026-11-04-a" }, ctx),
			withNorth({}),
		);

		// THEN it knows the profile is gone, and a paid call would be refused
		expect(runCtx.brandProfile).toEqual(expect.objectContaining({ name: "north", gone: true }));
		expect(settingsRefusal(runCtx)?.code).toBe("failed");
	});
});

describe("contextForPage", () => {
	it("should read brand.json again for a page that outlives the runs, swapping its issues", async () => {
		// GIVEN a page started before brand.json was mended and given another style
		const ctx = testContext({
			brand: { imagePrompt: { suffix: "old style" } },
			settingsIssues: [BROKEN_BRAND_JSON, BROKEN_CONFIG],
			brandNow: () => ({ brand: { imagePrompt: { suffix: "new style" } }, issues: [] }),
		});

		// WHEN it reads a post on brand.json, and one made for north
		const own = await run(contextForPage(ctx, undefined, true));
		const norths = await run(contextForPage(ctx, "north", true), withNorth());

		// THEN the first has brand.json as it is now, without its old issue, and north's is its own
		expect(own.brand.imagePrompt?.suffix).toBe("new style");
		expect(own.settingsIssues).toEqual([BROKEN_CONFIG]);
		expect(norths.brand.imagePrompt?.suffix).toBe("cold light");
	});

	it("should keep the brand it started with over MCP, as that server's tools do", async () => {
		// GIVEN a page an MCP server serves, which reads no brand again
		const ctx = testContext({ brand: { imagePrompt: { suffix: "old style" } } });

		// THEN its context is the server's
		expect(await run(contextForPage(ctx, undefined, true))).toBe(ctx);
	});
});

describe("settingsRefusal", () => {
	it("should not ask to restart the MCP server for a profile's own issue", async () => {
		// GIVEN only north's file has an issue, which is read on every call
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });
		const northIssue: SettingsIssue = {
			source: brandFile(ctx.paths.data, "north"),
			risk: "brand",
			text: "look.textSize: Expected a number",
		};
		const runCtx = await run(
			contextForInput("image_generate", { post: "2026-11-04-a" }, ctx),
			withNorth({ north: { ...north, issues: [northIssue] } }),
		);

		// WHEN a paid call is refused for it
		const refusal = settingsRefusal(runCtx);

		// THEN it's refused, and the fix doesn't mention restarting
		expect(refusal?.message).toContain(northIssue.source);
		expect(refusal?.fix).not.toContain("restart");
	});
});
