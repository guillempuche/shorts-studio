import { describe, expect, it } from "vitest";
import { fakeBrands } from "../test/brands.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run } from "../test/fakes.ts";
import { seedPost } from "../test/posts.ts";
import { readPostView } from "./view.ts";

describe("readPostView", () => {
	it("should judge a post by its own brand profile, not the page's", async () => {
		// GIVEN a post made for north, whose profile file was removed since
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });

		// WHEN the review page reads it
		const view = await run(
			readPostView(ctx, "2026-11-04-a"),
			fakePorts({ brands: fakeBrands({}) }),
		);

		// THEN its next step is restoring north's file, as post show says
		expect(view.next).toMatch(/brands[\\/]north[\\/]brand\.json/);
	});

	it("should leave a post without a brand on brand.json", async () => {
		// GIVEN a post made without --brand
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");

		// WHEN the review page reads it
		const view = await run(readPostView(ctx, "2026-11-04-a"));

		// THEN its next step is the post's own, with nothing about a brand
		expect(view.next).not.toContain("brand");
	});
});
