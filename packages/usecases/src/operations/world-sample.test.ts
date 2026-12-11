import { existsSync, readFileSync } from "node:fs";
import { Effect, Fiber } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "../context.ts";
import { readLedger } from "../ledger.ts";
import { testContext } from "../test/context.ts";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { budgetShow } from "./budget.ts";
import { worldSample } from "./world-sample.ts";

const MODE = { dryRun: false, confirmed: true } as const;

/** Two worlds with two test scenes each. */
const ready = () => {
	const ctx = testContext();
	seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a kitchen", "a street"] });
	seedWorld(ctx, "dream", { style: "pastel haze", scenes: ["a cloud room", "a stair"] });
	const maker: FakeImageMaker = fakeImageMaker();
	return { ctx, maker, ports: fakePorts({ imageMaker: maker }) };
};

const sample = (
	ctx: Context,
	name: string,
	{
		dryRun = false,
		reroll = false,
		model,
	}: { dryRun?: boolean; reroll?: boolean; model?: string } = {},
) => worldSample.run({ name, model, reroll }, ctx, { dryRun, confirmed: true });

const ledgerOf = (ctx: Context) => Effect.runPromise(readLedger(ctx));

describe("world sample", () => {
	it("should estimate one image per scene and world on a dry run, spending nothing", async () => {
		// GIVEN daylight and dream, each with two scenes
		const { ctx, maker, ports } = ready();

		// WHEN both are sampled with a dry run
		const dry = await run(sample(ctx, "daylight,dream", { dryRun: true }), ports);

		// THEN four images are estimated at fake-fast's price, and nothing is sent or reserved
		expect(dry.planned.map((row) => [row.world, row.scene, row.action])).toEqual([
			["daylight", 0, "generate"],
			["daylight", 1, "generate"],
			["dream", 0, "generate"],
			["dream", 1, "generate"],
		]);
		expect(dry.estimateUsd).toBeCloseTo(0.04);
		expect(dry.budget?.fits).toBe(true);
		// AND its next step is the real run, which confirms the spend with yes
		expect(dry.nextSteps[0]).toMatchObject({
			tool: "world_sample",
			args: { name: "daylight,dream", yes: true },
		});
		expect(maker.submits).toEqual([]);
		expect(await ledgerOf(ctx)).toEqual([]);
	});

	it("should draw each scene in its world, keep the images, and skip them next time", async () => {
		// GIVEN daylight with two scenes
		const { ctx, maker, ports } = ready();

		// WHEN it's sampled, then sampled again
		const first = await run(sample(ctx, "daylight"), ports);
		const again = await run(sample(ctx, "daylight", { dryRun: true }), ports);

		// THEN each scene was drawn in daylight's style and kept, and the second run would skip both
		expect(maker.submits.map((s) => s.prompt)).toEqual([
			"a kitchen. Style: soft daylight.",
			"a street. Style: soft daylight.",
		]);
		expect(first.samples.every((s) => existsSync(s.file))).toBe(true);
		expect(again.planned.map((row) => row.action)).toEqual(["skip", "skip"]);
		expect(again.estimateUsd).toBe(0);
		// AND each image is reserved and settled under worlds/daylight
		const entries = await ledgerOf(ctx);
		expect(entries.filter((e) => e.type === "settle").map((e) => e.post)).toEqual([
			"worlds/daylight",
			"worlds/daylight",
		]);
	});

	it("should draw them again with the next seed on reroll", async () => {
		// GIVEN daylight sampled once
		const { ctx, maker, ports } = ready();
		await run(sample(ctx, "daylight"), ports);

		// WHEN it's sampled with reroll
		await run(sample(ctx, "daylight", { reroll: true }), ports);

		// THEN each scene was sent again with another seed
		const [a, b, c, d] = maker.submits;
		expect(maker.submits).toHaveLength(4);
		expect(c?.seed).not.toBe(a?.seed);
		expect(d?.seed).not.toBe(b?.seed);
	});

	it("should fetch a request already sent when a run is cut short, reserving nothing new", async () => {
		// GIVEN a sample run cut short while it waited for its first image
		const { ctx, maker, ports } = ready();
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a kitchen"] });
		maker.answer = "never";
		const fiber = Effect.runFork(sample(ctx, "daylight").pipe(Effect.provide(ports)));
		await vi.waitUntil(() => maker.waits === 1);
		await Effect.runPromise(Fiber.interrupt(fiber));
		maker.answer = "image";

		// WHEN it's run again
		const again = await run(sample(ctx, "daylight"), ports);

		// THEN the saved request is fetched, nothing new is sent, and one reservation was ever made
		expect(again.planned.map((row) => row.action)).toEqual(["resume"]);
		expect(maker.submits).toHaveLength(1);
		const entries = await ledgerOf(ctx);
		expect(entries.filter((e) => e.type === "reserve")).toHaveLength(1);
		expect(entries.filter((e) => e.type === "settle")).toHaveLength(1);
		expect(again.samples).toHaveLength(1);
	});

	it("should refuse a world without test scenes, naming the field", async () => {
		// GIVEN a world with no scenes
		const { ctx, ports } = ready();
		seedWorld(ctx, "plain", { style: "plain" });

		// WHEN it's sampled
		const error = await runFailure(sample(ctx, "plain", { dryRun: true }), ports);

		// THEN it's refused, naming --scenes
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--scenes");
	});

	it("should refuse, before reserving, a world with pictures and a model that takes none", async () => {
		// GIVEN daylight with a picture
		const { ctx, ports } = ready();
		seedWorldPictures(ctx, "daylight", "window");

		// WHEN it's sampled with fake-fast
		const error = await runFailure(sample(ctx, "daylight"), ports);

		// THEN it's refused, naming the world, and nothing is reserved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("daylight");
		expect(await ledgerOf(ctx)).toEqual([]);
	});

	it("should stop at the per-post cap, which counts each world's samples", async () => {
		// GIVEN a per-post cap of 1 cent, and daylight with two scenes at 1 cent each
		const { ctx, maker, ports } = ready();
		const capped = { ...ctx, config: { ...ctx.config, caps: { postUsd: 0.01 } } };

		// WHEN it's sampled
		const error = await runFailure(sample(capped, "daylight"), ports);

		// THEN the first scene is drawn and the second stops over budget
		expect(error.code).toBe("over-budget");
		expect(maker.submits).toHaveLength(1);
		expect(
			readFileSync(`${capped.paths.data}/worlds/daylight/samples/samples.jsonl`, "utf8"),
		).toContain('"scene":0');
	});
});

describe("budget show for a world's samples", () => {
	it("should list a world's samples under worlds/<name>, at $0 before any", async () => {
		// GIVEN daylight, not sampled yet
		const { ctx, ports } = ready();

		// WHEN its spend is shown, then after one sample run
		const before = await run(
			budgetShow.run({ post: "worlds/daylight", by: undefined }, ctx, MODE),
			ports,
		);
		await run(sample(ctx, "daylight"), ports);
		const after = await run(
			budgetShow.run({ post: "worlds/daylight", by: undefined }, ctx, MODE),
			ports,
		);

		// THEN it's listed at $0, then at the two images' cost
		expect(before.posts).toEqual([{ post: "worlds/daylight", usd: 0 }]);
		expect(after.posts[0]?.usd).toBeCloseTo(0.02);
	});

	it("should refuse a world that isn't there", async () => {
		// GIVEN daylight and dream
		const { ctx, ports } = ready();

		// WHEN the spend of worlds/dayligt is shown
		const error = await runFailure(
			budgetShow.run({ post: "worlds/dayligt", by: undefined }, ctx, MODE),
			ports,
		);

		// THEN it's a usage error suggesting daylight
		expect(error.fix).toContain("daylight");
	});
});

describe("world sample's picture limits", () => {
	it("should refuse, before reserving, more pictures than the model takes", async () => {
		// GIVEN daylight with 4 pictures, and fake-cast, which takes at most 3
		const { ctx, ports } = ready();
		seedWorldPictures(ctx, "daylight", "a", "b", "c", "d");

		// WHEN it's sampled with fake-cast
		const error = await runFailure(sample(ctx, "daylight", { model: "fake-cast" }), ports);

		// THEN it's refused, naming the limit, and nothing is reserved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("at most 3");
		expect(await ledgerOf(ctx)).toEqual([]);
	});
});
