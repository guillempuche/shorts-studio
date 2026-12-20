import { isScriptApproved } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { readPost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { approveAsIs, readyForImages, seedPost } from "../test/posts.ts";
import { seedWorld } from "../test/worlds.ts";
import { beatSet } from "./beat.ts";
import { postCreate } from "./post.ts";
import { postShow } from "./post-show.ts";

const MODE = { dryRun: false, confirmed: true } as const;
const SLUG = "2026-11-04-worlds";

const create = (ctx: Context, world: string | undefined) =>
	postCreate.run(
		{ post: SLUG, title: undefined, notes: undefined, mode: undefined, brand: undefined, world },
		ctx,
		MODE,
	);

const setWorld = (ctx: Context, beat: number, world: string) =>
	beatSet.run(
		{
			post: SLUG,
			beats: undefined,
			from: undefined,
			beat,
			prompt: undefined,
			moment: undefined,
			motion: undefined,
			characters: undefined,
			world,
			continues: undefined,
		},
		ctx,
		MODE,
	);

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

/** A data folder with the worlds daylight and dream. */
const withWorlds = (ctx: Context): Context => {
	seedWorld(ctx, "daylight", { style: "soft daylight" });
	seedWorld(ctx, "dream", { style: "pastel haze" });
	return ctx;
};

describe("post create --world", () => {
	it("should record the world asked for", async () => {
		// GIVEN the worlds daylight and dream
		const ctx = withWorlds(testContext());

		// WHEN a post is created in daylight
		const result = await run(create(ctx, "daylight"));

		// THEN post.json names daylight
		expect(result.world).toBe("daylight");
		expect((await postOf(ctx)).world).toBe("daylight");
	});

	it("should record the brand's default world, which a later default doesn't change", async () => {
		// GIVEN a brand whose default world is daylight
		const ctx = withWorlds(testContext({ brand: { defaultWorld: "daylight" } }));

		// WHEN a post is created without --world, and the default later becomes dream
		await run(create(ctx, undefined));
		const later = { ...ctx, brand: { ...ctx.brand, defaultWorld: "dream" } };

		// THEN the post still names daylight
		expect((await Effect.runPromise(readPost(later, SLUG))).world).toBe("daylight");
	});

	it("should refuse a misspelt world, suggest the closest, and create nothing", async () => {
		// GIVEN the worlds daylight and dream
		const ctx = withWorlds(testContext());

		// WHEN a post is created in dayligt
		const error = await runFailure(create(ctx, "dayligt"));

		// THEN it fails with usage, suggesting daylight, and there's no post
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("daylight");
		expect(error.nextSteps?.[0]?.args).toMatchObject({ world: "daylight" });
		await runFailure(readPost(ctx, SLUG));
	});

	it("should make a post without a world when the brand's default has no file, saying so", async () => {
		// GIVEN a brand whose default world isn't there
		const ctx = testContext({ brand: { defaultWorld: "gone" } });

		// WHEN a post is created
		const result = await run(create(ctx, undefined));

		// THEN it has no world, and the note names the default
		expect((await postOf(ctx)).world).toBeUndefined();
		expect(result.worldNote).toContain("gone");
	});
});

describe("beat set world", () => {
	it("should give one beat its own world, and take it back with an empty one", async () => {
		// GIVEN a post in daylight
		const ctx = withWorlds(testContext());
		await seedPost(ctx, SLUG, { ...readyForImages(), world: "daylight" });

		// WHEN beat 1 is set to dream, then back to the post's world
		await run(setWorld(ctx, 1, "dream"));
		const moved = (await postOf(ctx)).beats?.items[1]?.world;
		await run(setWorld(ctx, 1, ""));

		// THEN it was in dream, then took the post's world again
		expect(moved).toBe("dream");
		expect((await postOf(ctx)).beats?.items[1]).not.toHaveProperty("world");
	});

	it("should refuse a world with no file and save nothing", async () => {
		// GIVEN a post with beats
		const ctx = withWorlds(testContext());
		await seedPost(ctx, SLUG, readyForImages());
		const before = (await postOf(ctx)).revision;

		// WHEN beat 1 is set to drem
		const error = await runFailure(setWorld(ctx, 1, "drem"));

		// THEN it's a usage error suggesting dream, and nothing changed
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("dream");
		expect((await postOf(ctx)).revision).toBe(before);
	});

	it("should need the script approved again when a beat moves to another world", async () => {
		// GIVEN an approved post in daylight
		const ctx = withWorlds(testContext());
		await seedPost(ctx, SLUG, { ...readyForImages(), world: "daylight" });
		await approveAsIs(ctx, SLUG);
		expect(isScriptApproved(await postOf(ctx))).toBe(true);

		// WHEN beat 1 moves to dream
		await run(setWorld(ctx, 1, "dream"));

		// THEN the approval no longer holds, and post show says the world of beat 1 changed
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));
		expect(JSON.stringify(shown)).toContain("the world of beat 1");
	});
});
