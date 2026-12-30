// post create --brand, and what post list and post show say about a post's brand.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/kernel";
import { readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { withPostBrand } from "../post-brand.ts";
import { fakeBrands } from "../test/brands.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedPost } from "../test/posts.ts";
import { postCreate } from "./post.ts";
import { postList, postShow } from "./post-show.ts";

const MODE = { dryRun: false, confirmed: true } as const;

const ports = fakePorts({
	brands: fakeBrands({ north: { brand: {} }, south: { brand: {} } }),
});

const create = (brand: string | undefined) => ({
	post: "morning-routine",
	title: undefined,
	notes: undefined,
	mode: undefined,
	world: undefined,
	brand,
});

describe("post create --brand", () => {
	it("should record the brand profile in post.json", async () => {
		// GIVEN profiles north and south
		const ctx = testContext();

		// WHEN a post is created for north
		const created = await run(postCreate.run(create("north"), ctx, MODE), ports);

		// THEN post.json records north, and the result says so
		expect(created.brand).toBe("north");
		expect((await run(readPost(ctx, created.slug))).brand).toBe("north");
	});

	it("should refuse a brand that isn't a profile, suggesting the closest and making nothing", async () => {
		// GIVEN profiles north and south
		const ctx = testContext();

		// WHEN a post is created for nort
		const error = (await runFailure(
			postCreate.run(create("nort"), ctx, MODE),
			ports,
		)) as ShortsError;

		// THEN it's a usage error that names north, with the same call for north first
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("north");
		expect(error.nextSteps[0]).toEqual(
			expect.objectContaining({
				tool: "post_create",
				args: { post: "morning-routine", brand: "north" },
			}),
		);
		// AND no post folder is made
		expect(existsSync(join(ctx.paths.posts, "mine"))).toBe(false);
	});

	it("should refuse a name no profile can have, such as default", async () => {
		// GIVEN profiles north and south
		const ctx = testContext();

		// WHEN a post is created for default
		const error = (await runFailure(
			postCreate.run(create("default"), ctx, MODE),
			ports,
		)) as ShortsError;

		// THEN it's a usage error giving the name's rule, and nothing is made
		expect(error.code).toBe("usage");
		expect(error.message).toContain("not default");
		expect(existsSync(join(ctx.paths.posts, "mine"))).toBe(false);
	});

	it("should give the name's rule for capitals, still suggesting the profile meant", async () => {
		// GIVEN profiles north and south
		const ctx = testContext();

		// WHEN a post is created for North
		const error = (await runFailure(
			postCreate.run(create("North"), ctx, MODE),
			ports,
		)) as ShortsError;

		// THEN the message says what a brand's name is, and the fix and first step name north
		expect(error.code).toBe("usage");
		expect(error.message).toContain("lowercase letters, digits and dashes");
		expect(error.fix).toContain("north");
		expect(error.nextSteps[0]).toEqual(
			expect.objectContaining({ args: expect.objectContaining({ brand: "north" }) }),
		);
	});

	it("should say which brand a post made without --brand uses, when profiles exist", async () => {
		// GIVEN profiles north and south
		const ctx = testContext();

		// WHEN a post is created without a brand
		const created = await run(postCreate.run(create(undefined), ctx, MODE), ports);

		// THEN it records none, and the note names brand.json and the profiles
		expect(created.brand).toBeUndefined();
		expect(created.brandNote).toContain("brand.json");
		expect(created.brandNote).toContain("north, south");
	});

	it("should still create the post when the profiles can't be listed, leaving the note out", async () => {
		// GIVEN a brands folder that can't be read
		const ctx = testContext();
		const unreadable = {
			...fakeBrands(),
			list: () => Effect.fail(fail("failed", "brands/ can't be read", "Fix its permissions.")),
		};

		// WHEN a post is created without a brand
		const created = await run(
			postCreate.run(create(undefined), ctx, MODE),
			fakePorts({ brands: unreadable }),
		);

		// THEN the post is made, with no note
		expect(created.slug).toBe("2026-11-04-morning-routine");
		expect(created.brandNote).toBeUndefined();
	});

	it("should add no note when there are no profiles", async () => {
		// GIVEN no profiles
		const ctx = testContext();

		// WHEN a post is created without a brand
		const created = await run(postCreate.run(create(undefined), ctx, MODE));

		// THEN there's nothing to say
		expect(created.brandNote).toBeUndefined();
	});
});

describe("post list and post show, with brands", () => {
	it("should show each post's brand", async () => {
		// GIVEN a post for north and one on brand.json
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });
		await seedPost(ctx, "2026-11-04-b");

		// WHEN posts are listed and the first is shown
		const listed = await run(postList.run({ stage: undefined }, ctx, MODE), ports);
		const shown = await run(
			withPostBrand(postShow).run({ post: "2026-11-04-a" }, ctx, MODE),
			ports,
		);

		// THEN north's post says north, and the other none
		const brandOf = (slug: string) => listed.posts.find((post) => post.slug === slug)?.brand;
		expect([brandOf("2026-11-04-a"), brandOf("2026-11-04-b")]).toEqual(["north", undefined]);
		expect(shown).toEqual(expect.objectContaining({ brand: "north" }));
	});

	it("should make restoring a gone profile the user's next step", async () => {
		// GIVEN a post for north, whose file was removed since
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });

		// WHEN it's shown
		const shown = await run(
			withPostBrand(postShow).run({ post: "2026-11-04-a" }, ctx, MODE),
			fakePorts({ brands: fakeBrands({}) }),
		);

		// THEN it says so, and the only step is the user's
		expect(shown).toEqual(expect.objectContaining({ brand: "north", brandGone: true }));
		expect((shown as { nextSteps: unknown }).nextSteps).toEqual([
			expect.objectContaining({ by: "user", note: expect.stringContaining("brands") }),
		]);
	});
});
