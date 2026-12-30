import { existsSync, readFileSync, rmSync } from "node:fs";
import type { Context } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it, vi } from "vitest";
import { readLedger } from "../ledger.ts";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { expectValidStep } from "../test/steps.ts";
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
		scene,
	}: { dryRun?: boolean; reroll?: boolean; model?: string; scene?: string } = {},
) => worldSample.run({ name, scene, model, reroll }, ctx, { dryRun, confirmed: true });

const ledgerOf = (ctx: Context) => Effect.runPromise(readLedger(ctx));

/** Every sample kept for a world, whatever style it was drawn in. */
const keptLines = (ctx: Context, name: string) =>
	readFileSync(`${ctx.paths.data}/worlds/${name}/samples/samples.jsonl`, "utf8").trim().split("\n");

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

	it("should return the pictures kept from an earlier run with the new ones, in scene order", async () => {
		// GIVEN daylight sampled before dream was thought of
		const { ctx, maker, ports } = ready();
		const before = await run(sample(ctx, "daylight"), ports);

		// WHEN both are sampled
		const both = await run(sample(ctx, "daylight,dream"), ports);

		// THEN daylight's kept pictures come back beside dream's new ones
		expect(both.samples.map((s) => [s.world, s.scene])).toEqual([
			["daylight", 0],
			["daylight", 1],
			["dream", 0],
			["dream", 1],
		]);
		expect(both.samples.slice(0, 2)).toEqual(before.samples);
		// AND only dream's were drawn and paid for, as the text says
		expect(maker.submits).toHaveLength(4);
		expect(both.estimateUsd).toBeCloseTo(0.02);
		expect(worldSample.render?.(both)).toContain("Drew 2, fetched 0, skipped 2");
	});

	it("should show what's drawn already before offering to pay again", async () => {
		// GIVEN daylight sampled with a model of the user's choice
		const { ctx, maker, ports } = ready();
		const first = await run(sample(ctx, "daylight", { model: "fake-fast" }), ports);

		// WHEN it's sampled again, dry run first
		const dry = await run(sample(ctx, "daylight", { model: "fake-fast", dryRun: true }), ports);

		// THEN the first step is the run that shows them, and drawing again is the other choice
		expect(dry.nextSteps).toMatchObject([
			{ tool: "world_sample", args: { name: "daylight", model: "fake-fast" } },
			{ or: true, args: { name: "daylight", model: "fake-fast", reroll: true, dryRun: true } },
		]);
		expect(dry.nextSteps[0]?.args).not.toHaveProperty("yes");
		// AND that run returns the same pictures, unconfirmed and unpaid
		const again = await run(
			worldSample.run(
				{ name: "daylight", scene: undefined, model: "fake-fast", reroll: false },
				ctx,
				{
					dryRun: false,
					confirmed: false,
				},
			),
			ports,
		);
		expect(again.samples).toEqual(first.samples);
		expect(maker.submits).toHaveLength(2);
	});

	it("should return what an interrupted comparison paid for when it's run again", async () => {
		// GIVEN a run that drew daylight, then failed on dream's first scene
		const { ctx, maker, ports } = ready();
		maker.refuse.add(3);
		await runFailure(sample(ctx, "daylight,dream"), ports);
		const paid = maker.submits.length;

		// WHEN it's run again
		const again = await run(sample(ctx, "daylight,dream"), ports);

		// THEN daylight's pictures come back without a new request, and dream's are drawn
		expect(again.planned.map((row) => row.action)).toEqual([
			"skip",
			"skip",
			"generate",
			"generate",
		]);
		expect(maker.submits).toHaveLength(paid + 2);
		expect(again.samples.map((s) => s.world)).toEqual(["daylight", "daylight", "dream", "dream"]);
		expect(again.samples.every((s) => existsSync(s.file))).toBe(true);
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

	it("should show a scene's newest picture after a reroll, and none of an earlier style", async () => {
		// GIVEN daylight sampled, then rerolled
		const { ctx, maker, ports } = ready();
		await run(sample(ctx, "daylight"), ports);
		const rerolled = await run(sample(ctx, "daylight", { reroll: true }), ports);

		// WHEN it's sampled again
		const again = await run(sample(ctx, "daylight"), ports);

		// THEN the reroll's pictures come back, with nothing new sent
		expect(again.samples).toEqual(rerolled.samples);
		expect(maker.submits).toHaveLength(4);
		// AND once its style changes, its scenes are drawn anew
		seedWorld(ctx, "daylight", { style: "hard noon light", scenes: ["a kitchen", "a street"] });
		const restyled = await run(sample(ctx, "daylight", { dryRun: true }), ports);
		expect(restyled.planned.map((row) => row.action)).toEqual(["generate", "generate"]);
	});

	it("should keep, but not show as the world's look, a picture paid for in its earlier style", async () => {
		// GIVEN a sample paid for whose download dropped, and then a new style for its world
		const { ctx, maker, ports } = ready();
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a kitchen"] });
		maker.downloadFails = 1;
		await runFailure(sample(ctx, "daylight"), ports);
		seedWorld(ctx, "daylight", { style: "hard noon light", scenes: ["a kitchen"] });

		// WHEN it's sampled again
		const restyled = await run(sample(ctx, "daylight"), ports);

		// THEN one picture comes back for its scene, the one in the new style
		expect(maker.submits.at(-1)?.prompt).toContain("hard noon light");
		expect(restyled.samples).toHaveLength(1);
		const again = await run(sample(ctx, "daylight"), ports);
		expect(again.samples).toEqual(restyled.samples);
		expect(maker.submits).toHaveLength(2);
		// AND the earlier one is fetched, kept and settled, since it's paid for
		expect(keptLines(ctx, "daylight")).toHaveLength(2);
		const entries = await ledgerOf(ctx);
		expect(entries.filter((e) => e.type === "settle")).toHaveLength(2);
	});

	it("should show one picture per scene, the newest, after a reroll whose download dropped", async () => {
		// GIVEN daylight sampled, then a reroll paid for but not fetched
		const { ctx, maker, ports } = ready();
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a kitchen"] });
		const first = await run(sample(ctx, "daylight"), ports);
		maker.downloadFails = 1;
		await runFailure(sample(ctx, "daylight", { reroll: true }), ports);

		// WHEN it's sampled plainly
		const again = await run(sample(ctx, "daylight"), ports);

		// THEN the reroll is fetched, and it's the one picture shown
		expect(again.planned.map((row) => row.action)).toEqual(["resume"]);
		expect(again.samples).toHaveLength(1);
		expect(again.samples).not.toEqual(first.samples);
		expect(maker.submits).toHaveLength(2);
	});

	it("should offer to draw a scene again when its kept picture is gone", async () => {
		// GIVEN daylight sampled, and one of its two pictures deleted
		const { ctx, maker, ports } = ready();
		const first = await run(sample(ctx, "daylight"), ports);
		rmSync(first.samples[0]?.file ?? "");

		// WHEN it's sampled again with a dry run
		const dry = await run(sample(ctx, "daylight", { dryRun: true }), ports);

		// THEN the missing one is planned and priced, and the run to make it needs a yes
		expect(dry.planned.map((row) => row.action)).toEqual(["generate", "skip"]);
		expect(dry.estimateUsd).toBeCloseTo(0.01);
		expect(dry.nextSteps[0]).toMatchObject({ tool: "world_sample", args: { yes: true } });
		// AND that run brings back both pictures
		const again = await run(sample(ctx, "daylight"), ports);
		expect(maker.submits).toHaveLength(3);
		expect(again.samples.map((s) => [s.scene, existsSync(s.file)])).toEqual([
			[0, true],
			[1, true],
		]);
	});

	it("should say a picture was flagged by the safety checker, now and when it's shown again", async () => {
		// GIVEN a provider whose checker flags daylight's first scene
		const { ctx, maker, ports } = ready();
		maker.flag.add(1);

		// WHEN it's sampled, then asked for again
		const first = await run(sample(ctx, "daylight"), ports);
		const again = await run(sample(ctx, "daylight"), ports);

		// THEN that picture says so both times, in the data, its label and the text
		for (const result of [first, again]) {
			expect(result.samples.map((s) => s.flagged)).toEqual([true, undefined]);
			expect(worldSample.pictures?.(result).map((picture) => picture.label)).toEqual([
				"daylight, scene 0 (flagged by the provider's safety checker)",
				"daylight, scene 1",
			]);
			expect(worldSample.render?.(result)).toContain("flagged");
		}
	});

	it("should say what a failed run paid for is kept, and comes back free", async () => {
		// GIVEN a provider that refuses dream's first scene, after daylight's two were drawn
		const { ctx, maker, ports } = ready();
		maker.refuse.add(3);

		// WHEN both are sampled
		const error = await runFailure(sample(ctx, "daylight,dream"), ports);

		// THEN the failure says what's kept, beside its own fix
		expect(error.message).toContain("2 pictures drawn before that are kept");
		expect(error.message).toContain("no cost");
		// AND a run that fails before drawing anything says nothing of the kind
		maker.refuse.add(4);
		const nothing = await runFailure(sample(ctx, "dream"), ports);
		expect(nothing.message).not.toContain("kept");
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
		// AND the agent's step gives that world its scenes
		expect(error.nextSteps).toMatchObject([
			{ tool: "world_add", args: { name: "plain", scenes: "<scenes>" }, fill: ["scenes"] },
		]);
		for (const step of error.nextSteps) expectValidStep(step, "a world without scenes");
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

describe("world sample on some scenes", () => {
	it("should plan and price only the scene named, and suggest the run for it", async () => {
		// GIVEN daylight with two scenes at 1 cent each
		const { ctx, ports } = ready();

		// WHEN its second scene is asked for with a dry run
		const dry = await run(
			sample(ctx, "daylight", { scene: "1", model: "fake-fast", dryRun: true }),
			ports,
		);

		// THEN only that scene is planned and priced, under the number it has among all of them
		expect(dry.planned.map((row) => [row.world, row.scene, row.action])).toEqual([
			["daylight", 1, "generate"],
		]);
		expect(dry.estimateUsd).toBeCloseTo(0.01);
		// AND the step is the real run on that scene
		expect(dry.nextSteps[0]?.args).toEqual({
			name: "daylight",
			scene: "1",
			model: "fake-fast",
			yes: true,
		});
	});

	it("should draw and pay for the scene named alone, in each world", async () => {
		// GIVEN daylight and dream, each with two scenes
		const { ctx, maker, ports } = ready();

		// WHEN the second scene of both is sampled
		const drawn = await run(sample(ctx, "daylight,dream", { scene: "1" }), ports);

		// THEN each world's second scene is drawn and paid for, and no other
		expect(maker.submits.map((s) => s.prompt)).toEqual([
			"a street. Style: soft daylight.",
			"a stair. Style: pastel haze.",
		]);
		const reserved = (await ledgerOf(ctx)).filter((entry) => entry.type === "reserve");
		expect(reserved).toHaveLength(2);
		// AND the results and the pictures' labels give its number, and say nothing of the others
		expect(drawn.planned.map((row) => row.scene)).toEqual([1, 1]);
		expect(drawn.samples.map((s) => [s.world, s.scene])).toEqual([
			["daylight", 1],
			["dream", 1],
		]);
		expect(worldSample.pictures?.(drawn).map((picture) => picture.label)).toEqual([
			"daylight, scene 1",
			"dream, scene 1",
		]);
		expect(worldSample.render?.(drawn)).not.toContain("scene 0");
	});

	it("should keep the scene and the reroll in the run a dry run suggests", async () => {
		// GIVEN daylight with both scenes drawn
		const { ctx, ports } = ready();
		await run(sample(ctx, "daylight"), ports);

		// WHEN drawing one of them again is priced
		const dry = await run(
			sample(ctx, "daylight", { scene: "1", reroll: true, dryRun: true }),
			ports,
		);

		// THEN the step that pays draws that scene again, and no other
		expect(dry.nextSteps[0]?.args).toEqual({
			name: "daylight",
			scene: "1",
			reroll: true,
			yes: true,
		});
	});

	it("should take several scenes, each once", async () => {
		// GIVEN a world with three scenes
		const { ctx, ports } = ready();
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a", "b", "c"] });

		// WHEN two are named, one of them twice
		const dry = await run(sample(ctx, "daylight", { scene: "2, 0,2", dryRun: true }), ports);

		// THEN each is planned once
		expect(dry.planned.map((row) => row.scene)).toEqual([0, 2]);
	});

	it("should draw only the scene named again on reroll, keeping the other's picture", async () => {
		// GIVEN daylight with both scenes drawn
		const { ctx, maker, ports } = ready();
		const first = await run(sample(ctx, "daylight"), ports);

		// WHEN its second scene is rerolled
		const rerolled = await run(sample(ctx, "daylight", { scene: "1", reroll: true }), ports);

		// THEN only that scene is sent again, with another seed
		expect(maker.submits).toHaveLength(3);
		expect(maker.submits[2]?.prompt).toBe(maker.submits[1]?.prompt);
		expect(maker.submits[2]?.seed).not.toBe(maker.submits[1]?.seed);
		expect(rerolled.samples.map((s) => s.scene)).toEqual([1]);
		// AND the world now shows the first scene's picture and the new one
		const all = await run(sample(ctx, "daylight"), ports);
		expect(all.samples).toEqual([first.samples[0], rerolled.samples[0]]);
	});

	it("should offer to show or redraw just the scene named once it's drawn", async () => {
		// GIVEN daylight with its first scene drawn
		const { ctx, ports } = ready();
		await run(sample(ctx, "daylight", { scene: "0" }), ports);

		// WHEN that scene is asked for again with a dry run
		const dry = await run(sample(ctx, "daylight", { scene: "0", dryRun: true }), ports);

		// THEN both steps, showing it and drawing it again, are for that scene
		expect(dry.nextSteps.map((step) => step.args)).toEqual([
			{ name: "daylight", scene: "0" },
			{ name: "daylight", scene: "0", reroll: true, dryRun: true },
		]);
	});

	it("should say a paid picture of a scene left out is waiting, and how to fetch it for free", async () => {
		// GIVEN daylight's second scene paid for with a model of the user's choice, whose download dropped
		const { ctx, maker, ports } = ready();
		maker.downloadFails = 1;
		await runFailure(sample(ctx, "daylight", { scene: "1", model: "fake-fast" }), ports);
		const fetchesBefore = maker.results;

		// WHEN the first scene is priced, then sampled
		const dry = await run(sample(ctx, "daylight", { scene: "0", dryRun: true }), ports);
		const first = await run(sample(ctx, "daylight", { scene: "0" }), ports);

		// THEN only the first scene's image is fetched
		expect(first.samples.map((s) => s.scene)).toEqual([0]);
		expect(maker.results).toBe(fetchesBefore + 1);
		// AND both answers name the second as waiting, with the call for it, which takes no yes
		for (const answer of [dry, first]) {
			expect(answer.waiting).toEqual([{ world: "daylight", scene: 1 }]);
			expect(worldSample.render?.(answer)).toContain("daylight, scene 1");
			const step = answer.nextSteps.find((next) => next.args?.["scene"] === "1");
			expect(step?.args).toEqual({ name: "daylight", scene: "1", model: "fake-fast" });
			if (step !== undefined) expectValidStep(step, "world sample");
		}
		// AND that call, unconfirmed, fetches it and pays for nothing more
		const fetched = await run(
			worldSample.run({ name: "daylight", scene: "1", model: "fake-fast", reroll: false }, ctx, {
				dryRun: false,
				confirmed: false,
			}),
			ports,
		);
		expect(fetched.samples.map((s) => s.scene)).toEqual([1]);
		expect(fetched.waiting).toBeUndefined();
		expect(maker.submits).toHaveLength(2);
	});

	it("should point at a dry run for a waiting picture the world has moved on from", async () => {
		// GIVEN a paid picture of daylight's second scene waiting, and the world left with one scene
		const { ctx, maker, ports } = ready();
		maker.downloadFails = 1;
		await runFailure(sample(ctx, "daylight", { scene: "1" }), ports);
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a kitchen"] });

		// WHEN its first scene is priced
		const dry = await run(sample(ctx, "daylight", { scene: "0", dryRun: true }), ports);

		// THEN the step for it can't pay: a dry run of the whole world, whose run fetches it
		expect(dry.waiting).toEqual([{ world: "daylight", scene: 1 }]);
		expect(dry.nextSteps.at(-1)?.args).toEqual({ name: "daylight", dryRun: true });
		// AND once that run has fetched it, none is waiting
		await run(sample(ctx, "daylight"), ports);
		const after = await run(sample(ctx, "daylight", { scene: "0", dryRun: true }), ports);
		expect(after.waiting).toBeUndefined();
	});

	it("should not offer to fetch a waiting picture while the provider's key is missing", async () => {
		// GIVEN a paid picture of daylight's second scene waiting, and the provider's key gone since
		const { ctx, maker, ports } = ready();
		maker.downloadFails = 1;
		await runFailure(sample(ctx, "daylight", { scene: "1" }), ports);
		const keyed = fakeImageMaker({ keys: [{ env: "FAKE_IMAGES_KEY", keychain: "fake-images" }] });

		// WHEN the first scene is priced
		const dry = await run(
			sample(ctx, "daylight", { scene: "0", dryRun: true }),
			fakePorts({ imageMaker: keyed }),
		);

		// THEN the picture is named, and the steps only ask for the key, which fetching needs too
		expect(dry.budget?.stoppedBy).toBe("missing-key");
		expect(dry.waiting).toEqual([{ world: "daylight", scene: 1 }]);
		expect(dry.nextSteps.some((step) => step.tool === "world_sample")).toBe(false);
	});

	it("should name the scene in the command to run again when the provider doesn't answer", async () => {
		// GIVEN a provider that never answers a request
		const { ctx, maker, ports } = ready();
		maker.answer = "held";

		// WHEN one scene is sampled and the deadline passes
		const error = await Effect.runPromise(
			Effect.gen(function* () {
				const running = yield* Effect.forkChild(
					Effect.flip(sample(ctx, "daylight", { scene: "0" })),
				);
				yield* Effect.promise(() => vi.waitUntil(() => maker.held === 1));
				yield* TestClock.adjust("60 seconds");
				return yield* Fiber.join(running);
			}).pipe(Effect.provide(ports), Effect.provide(TestClock.layer())),
		);

		// THEN the command doesn't draw the scene left out
		expect(error.fix).toContain("world sample --name daylight --scene 0 ");
	});

	it("should keep the model and leave out scenes redrawn already when a reroll gets no answer", async () => {
		// GIVEN daylight drawn, and a provider that stops answering after one more request
		const { ctx, maker, ports } = ready();
		await run(sample(ctx, "daylight", { model: "fake-fast" }), ports);
		const submitsBeforeStall = maker.submits.length + 1;
		const stalling: FakeImageMaker = Object.assign(Object.create(maker), {
			submit: (...request: Parameters<FakeImageMaker["submit"]>) =>
				Effect.suspend(() => {
					if (maker.submits.length === submitsBeforeStall) maker.answer = "held";
					return maker.submit(...request);
				}),
		});

		// WHEN both scenes are rerolled, and the deadline passes on the second
		const error = await Effect.runPromise(
			Effect.gen(function* () {
				const running = yield* Effect.forkChild(
					Effect.flip(sample(ctx, "daylight", { model: "fake-fast", reroll: true })),
				);
				yield* Effect.promise(() => vi.waitUntil(() => maker.held === 1));
				yield* TestClock.adjust("60 seconds");
				return yield* Fiber.join(running);
			}).pipe(
				Effect.provide(fakePorts({ imageMaker: stalling })),
				Effect.provide(TestClock.layer()),
			),
		);

		// THEN the command redraws only the second, with the same model: the first is paid for
		expect(error.fix).toContain(
			"world sample --name daylight --scene 1 --model fake-fast --reroll",
		);
	});

	it("should name the scene when the model can't take the world's pictures", async () => {
		// GIVEN daylight with a picture, and fake-fast, which takes none
		const { ctx, ports } = ready();
		seedWorldPictures(ctx, "daylight", "window");

		// WHEN one scene is sampled with it
		const error = await runFailure(sample(ctx, "daylight", { scene: "0" }), ports);

		// THEN the command with another model is for that scene
		expect(error.fix).toContain("world sample --name daylight --scene 0 --model <model>");
	});

	it("should refuse a scene the world doesn't have, naming the ones it has", async () => {
		// GIVEN dream with one scene
		const { ctx, maker, ports } = ready();
		seedWorld(ctx, "dream", { style: "pastel haze", scenes: ["a cloud room"] });

		// WHEN the scene an agent counting from one would name is sampled
		const error = await runFailure(sample(ctx, "dream", { scene: "1" }), ports);

		// THEN it's refused, with the number and the text of the scene there is
		expect(error.code).toBe("usage");
		expect(error.message).toContain('"1"');
		expect(error.message).toContain('0 ("a cloud room")');
		expect(maker.submits).toEqual([]);
		expect(await ledgerOf(ctx)).toEqual([]);
		// AND its step is a dry run with the scene left to fill in
		const [step] = error.nextSteps;
		expect(step).toMatchObject({
			tool: "world_sample",
			args: { name: "dream", dryRun: true },
			fill: ["scene"],
		});
		if (step !== undefined) expectValidStep(step, "world sample");
	});

	it("should draw nothing when a later world lacks the scene", async () => {
		// GIVEN daylight with two scenes and dream with one
		const { ctx, maker, ports } = ready();
		seedWorld(ctx, "dream", { style: "pastel haze", scenes: ["a cloud room"] });

		// WHEN the second scene of both is sampled
		const error = await runFailure(sample(ctx, "daylight,dream", { scene: "1" }), ports);

		// THEN dream is named, with the scenes of both, and daylight isn't drawn either
		expect(error.message).toContain('No scene "1" in dream');
		expect(error.message).toContain('daylight has 0 ("a kitchen"), 1 ("a street")');
		expect(error.message).toContain('dream has 0 ("a cloud room")');
		expect(maker.submits).toEqual([]);
		// AND each world has its own step, so the scene picked for dream isn't drawn in daylight
		expect(error.nextSteps.map((step) => step.args)).toEqual([
			{ name: "daylight", scene: "1", dryRun: true },
			{ name: "dream", scene: "<scene>", dryRun: true },
		]);
	});

	it.each(["dog park", "1.5", "-1", "0x0", "", "0,"])(
		"should refuse %j as a scene number",
		async (scene) => {
			// GIVEN daylight with two scenes
			const { ctx, maker, ports } = ready();

			// WHEN it's sampled with a scene that isn't a whole number from 0
			const error = await runFailure(sample(ctx, "daylight", { scene }), ports);

			// THEN it's refused, and no scene is drawn in its place
			expect(error.code).toBe("usage");
			expect(maker.submits).toEqual([]);
		},
	);
});
