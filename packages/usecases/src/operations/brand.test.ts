import type { SettingsIssue } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { fakeBrands } from "../test/brands.ts";
import { fakePorts, run } from "../test/fakes.ts";
import { seedPost } from "../test/posts.ts";
import { brandList } from "./brand.ts";

const MODE = { dryRun: false, confirmed: true } as const;

const northIssue: SettingsIssue = {
	source: "/data/brands/north/brand.json",
	risk: "brand",
	text: "look.textSize: Expected a number",
};

describe("brand list", () => {
	it("should list brand.json as default, then each profile with its look, posts and issues", async () => {
		// GIVEN north with its own text colour and an issue, and two posts for it, one on brand.json
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });
		await seedPost(ctx, "2026-11-04-b", { brand: "north" });
		await seedPost(ctx, "2026-11-04-c");
		const brands = fakeBrands({
			north: { brand: { look: { colours: { text: "#eeeeff" } } }, issues: [northIssue] },
		});

		// WHEN the brands are listed
		const listed = await run(brandList.run({}, ctx, MODE), fakePorts({ brands }));

		// THEN default comes first, then north, each with its posts and look
		expect(listed.brands.map(({ name, posts }) => [name, posts])).toEqual([
			["default", 1],
			["north", 2],
		]);
		expect(listed.brands[1]?.colours.text).toBe("#eeeeffff");
		expect(listed.brands[1]?.issues).toEqual([northIssue]);
	});

	it("should give brand.json its own issues only", async () => {
		// GIVEN a broken brand.json beside a broken config.json
		const brokenBrand: SettingsIssue = { source: "/data/brand.json", risk: "brand", text: "x" };
		const brokenCaps: SettingsIssue = { source: "/data/config.json", risk: "caps", text: "y" };
		const ctx = testContext({ settingsIssues: [brokenBrand, brokenCaps] });

		// WHEN the brands are listed
		const listed = await run(brandList.run({}, ctx, MODE));

		// THEN the default brand names brand.json's issue only
		expect(listed.brands[0]?.issues).toEqual([brokenBrand]);
	});
});
