// `world offer` and `world pick`: looks offered for a story's opening before its script is
// approved, spending as the post's own, and the user's pick of one, reused once approved.

import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import type { Context } from "@shorts-studio/manifest";
import {
	attemptsOf,
	mapBeats,
	postDir,
	readHistory,
	readPost,
	recordsBy,
	updatePost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Fiber } from "effect";
import { describe, expect, it, vi } from "vitest";
import { readLedger } from "../ledger.ts";
import { readPostView } from "../review-page/view.ts";
import { setSlides, slideInputs } from "../test/carousel.ts";
import { seedCharacter } from "../test/characters.ts";
import { fakeImageBytes, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages } from "../test/images.ts";
import { SAVED_SCRIPT, seedPost } from "../test/posts.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { attemptPick } from "./attempt.ts";
import { carouselRender } from "./carousel-render.ts";
import { fetchSavedFix } from "./image-requests.ts";
import { postArchive } from "./lifecycle.ts";
import { postHistory } from "./post-history.ts";
import { postShow } from "./post-show.ts";
import { scriptApprove } from "./script.ts";
import { worldOffer, worldPick } from "./world-offer.ts";

const SLUG = "2026-12-12-grandma";
const MODE = { dryRun: false, confirmed: true } as const;

/** A storyteller post with prompts and no approval, and three worlds, two with pictures. */
const ready = async ({
	characters,
	continues = false,
	config = { image: { model: "fake-cast" } },
}: {
	characters?: ReadonlyArray<string>;
	/** Beat 1 carries on from the opening. */
	continues?: boolean;
	config?: Context["config"];
} = {}) => {
	const ctx = testContext({ config });
	seedWorld(ctx, "daylight", { style: "soft daylight" });
	seedWorld(ctx, "dream", { style: "pastel haze" });
	seedWorld(ctx, "ink", { style: "ink wash" });
	seedWorldPictures(ctx, "dream", "cloud", "moon");
	seedWorldPictures(ctx, "ink", "brush");
	await seedPost(ctx, SLUG, {
		script: SAVED_SCRIPT,
		mode: "storyteller",
		world: "daylight",
		beats: {
			inputHash: "b",
			items: [
				{
					index: 0,
					start: 0,
					end: 2,
					text: "one",
					prompt: "grandma at the window",
					...(characters === undefined ? {} : { characters }),
				},
				{
					index: 1,
					start: 2,
					end: 4,
					text: "two",
					prompt: "the garden",
					...(continues ? { continues } : {}),
				},
			],
		},
	});
	const maker = fakeImageMaker();
	return { ctx, maker, ports: fakePorts({ imageMaker: maker }) };
};

const offer = (ctx: Context, ports: ReturnType<typeof fakePorts>, name: string, dryRun = false) =>
	run(
		worldOffer.run({ post: SLUG, name, model: undefined }, ctx, { dryRun, confirmed: true }),
		ports,
	);

const pick = (ctx: Context, name: string) => worldPick.run({ post: SLUG, name }, ctx, MODE);

/** Offers daylight and plain, which send no pictures, so every model takes them. */
const offerWith = (ctx: Context, ports: ReturnType<typeof fakePorts>, model: string) =>
	run(worldOffer.run({ post: SLUG, name: "daylight,plain", model }, ctx, MODE), ports);

/** The post's card on the review page. */
const cardOf = (ctx: Context, ports: ReturnType<typeof fakePorts>) =>
	run(readPostView(ctx, SLUG), ports);

/** The looks the review page lists for the opening: each world and its attempt. */
const looksOnPage = async (ctx: Context, ports: ReturnType<typeof fakePorts>) =>
	(await cardOf(ctx, ports)).entries.flatMap((entry) =>
		entry.kind === "look" ? entry.offers : [],
	);

/** The opening's images the page lists to judge, not as looks. */
const attemptsOnPage = async (ctx: Context, ports: ReturnType<typeof fakePorts>) =>
	(await cardOf(ctx, ports)).entries.flatMap((entry) =>
		entry.kind === "attempts" && entry.beat === 0 ? entry.candidates.map(({ id }) => id) : [],
	);

/** An approved script, and beat 1's picture made in the post's look: what another look undoes. */
const approvedWithPicture = async ({ continues = false } = {}) => {
	const post = await ready({ continues });
	await run(scriptApprove.run({ post: SLUG }, post.ctx, MODE), post.ports);
	await run(generateImages(post.ctx, SLUG, {}), post.ports);
	return post;
};

/** Gives the opening another prompt. */
const promptOpening = (ctx: Context, prompt: string) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed(mapBeats(post, (beat) => (beat.index === 0 ? { ...beat, prompt } : beat))),
		),
	);

const offers = async (ctx: Context) =>
	attemptsOf(await run(readHistory(ctx, SLUG))).filter((attempt) => attempt.offered === true);

describe("world offer", () => {
	it("should draw the opening once in each world, before the script is approved", async () => {
		// GIVEN a post whose script isn't approved
		const { ctx, maker, ports } = await ready();

		// WHEN three looks are offered
		await offer(ctx, ports, "daylight,dream,ink");

		// THEN beat 0 is drawn three times, each kept as an offered attempt in its world
		expect(maker.submits).toHaveLength(3);
		expect((await offers(ctx)).map((attempt) => [attempt.beat, attempt.world])).toEqual([
			[0, "daylight"],
			[0, "dream"],
			[0, "ink"],
		]);
		// AND the opening's image is untouched, and each look was reserved as the post's spend
		expect((await Effect.runPromise(readPost(ctx, SLUG))).beats?.items[0]?.image).toBeUndefined();
		const reserved = (await Effect.runPromise(readLedger(ctx))).filter(
			(entry) => entry.type === "reserve",
		);
		expect(reserved.map((entry) => ("post" in entry ? entry.post : ""))).toEqual([
			SLUG,
			SLUG,
			SLUG,
		]);
	});

	it.each(["daylight", "daylight,dream,ink,daylight2"])(
		"should refuse %s before reserving anything",
		async (name) => {
			// GIVEN a post ready for looks
			const { ctx, ports } = await ready();
			seedWorld(ctx, "daylight2", { style: "bright" });

			// WHEN one world, or four, are offered
			const error = await runFailure(
				worldOffer.run({ post: SLUG, name, model: undefined }, ctx, MODE),
				ports,
			);

			// THEN it fails with usage and nothing was reserved
			expect(error.code).toBe("usage");
			expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
		},
	);

	it("should draw nothing and spend nothing when asked again", async () => {
		// GIVEN looks already offered
		const { ctx, maker, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");

		// WHEN the same looks are offered again
		const again = await offer(ctx, ports, "daylight,dream");

		// THEN nothing more is sent, and it costs nothing
		expect(maker.submits).toHaveLength(2);
		expect(again.estimateUsd).toBe(0);
	});

	it("should name each look's picture, drawn now or before, and none on a dry run", async () => {
		// GIVEN daylight's look drawn already
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,ink");

		// WHEN it's offered again beside a new one, first as a dry run
		const planned = await offer(ctx, ports, "daylight,dream", true);
		const { offered } = await offer(ctx, ports, "daylight,dream");

		// THEN the dry run names no picture
		expect(planned.offered.map((look) => look.file)).toEqual([undefined, undefined]);
		// AND the real run names each world's own, in the order asked for
		const files = (await offers(ctx)).map(
			(attempt) => [attempt.world, join(postDir(ctx, SLUG), attempt.file)] as const,
		);
		const fileOf = new Map(files);
		expect(offered.map((look) => look.file)).toEqual([fileOf.get("daylight"), fileOf.get("dream")]);
		expect(offered.every((look) => existsSync(look.file ?? ""))).toBe(true);
	});

	it("should lead to the free run that shows the looks when all are drawn already", async () => {
		// GIVEN two looks drawn already
		const { ctx, maker, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");

		// WHEN they're offered again with a dry run
		const dry = await offer(ctx, ports, "daylight,dream", true);

		// THEN the first step shows them, without a yes, and the user's pick follows
		expect(dry.nextSteps[0]).toMatchObject({
			by: "agent",
			tool: "world_offer",
			args: { post: SLUG, name: "daylight,dream" },
			note: expect.stringContaining("costs nothing"),
		});
		expect(dry.nextSteps[0]?.args).not.toHaveProperty("yes");
		expect(dry.nextSteps[1]).toMatchObject({ by: "user" });
		expect(maker.submits).toHaveLength(2);
	});

	it("should offer to draw a look again when its picture is gone", async () => {
		// GIVEN two looks drawn already, and daylight's picture deleted
		const { ctx, ports } = await ready();
		const { offered } = await offer(ctx, ports, "daylight,dream");
		rmSync(offered[0]?.file ?? "");

		// WHEN they're offered again with a dry run
		const dry = await offer(ctx, ports, "daylight,dream", true);

		// THEN daylight's is planned and priced again
		expect(dry.offered.map((look) => look.action)).toEqual(["generate", "skip"]);
		expect(dry.nextSteps[0]?.args).toHaveProperty("yes", true);
	});

	it("should show the picture that's there when one look was drawn twice", async () => {
		// GIVEN daylight's look drawn, then drawn again with its file away, and only the first left
		const { ctx, ports } = await ready();
		const first = (await offer(ctx, ports, "daylight,dream")).offered[0]?.file ?? "";
		renameSync(first, `${first}.away`);
		const second = (await offer(ctx, ports, "daylight,dream")).offered[0]?.file ?? "";
		renameSync(`${first}.away`, first);
		rmSync(second);

		// WHEN it's offered again, and picked
		const { offered } = await offer(ctx, ports, "daylight,dream");
		const picked = await run(pick(ctx, "daylight"), ports);

		// THEN both take the first, whose file is there
		expect(second).not.toBe(first);
		expect(offered[0]?.file).toBe(first);
		expect(picked.file).toBe(first);
	});

	it("should say a look was flagged, so nobody chooses one that can't be picked", async () => {
		// GIVEN a provider whose checker flags the first look
		const { ctx, maker, ports } = await ready();
		maker.flag.add(1);

		// WHEN two are offered, then offered again
		const first = await offer(ctx, ports, "daylight,dream");
		const again = await offer(ctx, ports, "daylight,dream");

		// THEN daylight's says so both times, in the data, its label and the text
		for (const result of [first, again]) {
			expect(result.offered.map((look) => look.flagged)).toEqual([true, undefined]);
			expect(worldOffer.pictures?.(result).map((picture) => picture.label)).toEqual([
				"daylight (flagged by the provider's safety checker, so it can't be picked)",
				"dream",
			]);
			expect(worldOffer.render?.(result)).toContain("can't be picked");
		}
	});

	it("should send only the worlds' pictures when the opening names a person", async () => {
		// GIVEN an opening that names grandma, who has pictures
		const { ctx, maker, ports } = await ready({ characters: ["grandma"] });
		seedCharacter(ctx, "grandma", "front");

		// WHEN looks are offered in dream (two pictures) and ink (one)
		const result = await offer(ctx, ports, "dream,ink");

		// THEN only each world's pictures are sent, and the result says grandma is drawn from words
		expect(maker.submits.map((sent) => sent.pictures.length)).toEqual([2, 1]);
		expect(result.charactersNote).toContain("grandma");
	});

	it("should stop before reserving when the post's cap is reached", async () => {
		// GIVEN a post cap below one look's price
		const { ctx, ports } = await ready({
			config: { image: { model: "fake-cast" }, caps: { postUsd: 0.001 } },
		});

		// WHEN looks are offered
		const error = await runFailure(
			worldOffer.run({ post: SLUG, name: "daylight,dream", model: undefined }, ctx, MODE),
			ports,
		);

		// THEN it is over budget, and nothing was reserved
		expect(error.code).toBe("over-budget");
		expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
	});

	it("should name world offer, not a try, to fetch a look already paid for", async () => {
		// GIVEN an offer cut short while its look waits at the provider, the script not approved
		const { ctx, maker, ports } = await ready();
		maker.answer = "never";
		const waits = maker.waits;
		const fiber = Effect.runFork(
			worldOffer
				.run({ post: SLUG, name: "dream,ink", model: undefined }, ctx, MODE)
				.pipe(Effect.provide(ports)),
		);
		await vi.waitUntil(() => maker.waits === waits + 1);
		await Effect.runPromise(Fiber.interrupt(fiber));
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN the free fetch of its saved request is named, as a cap's or a refusal's fix does
		const fetch = fetchSavedFix(ctx, post, post.beats?.items.slice(0, 1) ?? []);

		// THEN it's world offer, which needs no approval, not a try, which does
		expect(fetch.cli).toBe(`world offer --post ${SLUG} --name <worlds>`);

		// AND it stays free when the next beat carries on from the opening: an offer draws only that
		const [opening, next] = post.beats?.items ?? [];
		if (opening === undefined || next === undefined) throw new Error("the post needs two beats");
		const chained = {
			...post,
			beats: { inputHash: "b", items: [opening, { ...next, continues: true }] },
		};
		expect(fetchSavedFix(ctx, chained, [opening]).what).toContain("at no cost");
	});

	it("should run again to fetch a look paid for in a world not named now", async () => {
		// GIVEN daylight and ink offered, then an offer of dream cut short after it was paid for
		const { ctx, maker, ports } = await ready();
		await offer(ctx, ports, "daylight,ink");
		maker.answer = "never";
		const waits = maker.waits;
		const fiber = Effect.runFork(
			worldOffer
				.run({ post: SLUG, name: "dream,ink", model: undefined }, ctx, MODE)
				.pipe(Effect.provide(ports)),
		);
		await vi.waitUntil(() => maker.waits === waits + 1);
		await Effect.runPromise(Fiber.interrupt(fiber));
		maker.answer = "image";

		// WHEN daylight and ink, both drawn already, are offered as a dry run
		const estimate = await offer(ctx, ports, "daylight,ink", true);

		// THEN it costs nothing, and its next step runs it to fetch the dream look, not a pick
		expect(estimate.estimateUsd).toBe(0);
		expect(estimate.nextSteps[0]?.tool).toBe("world_offer");
	});

	it("should keep the slides' own steps beside the pick, both on the review page", async () => {
		// GIVEN a Mac that can ask its owner, and a story with no look yet whose slides wait
		const { ctx, ports } = await ready();
		const onMac: Context = {
			...ctx,
			ownerPrompt: { ...noOwnerPrompt, available: Effect.succeed({ available: true }) },
		};
		await setSlides(
			onMac,
			SLUG,
			slideInputs().map(({ image: _, ...slide }) => slide),
			ports,
			"tiktok",
		);
		const slides = { post: SLUG, platform: "tiktok", aspect: undefined, force: false } as const;
		await run(carouselRender.run(slides, onMac, MODE), ports);

		// WHEN looks are offered
		const { nextSteps } = await offer(onMac, ports, "daylight,dream");

		// THEN each decision has its page step with its own command after it, and no pick comes twice
		const decisions = nextSteps.flatMap(({ by, decision }) =>
			decision === undefined ? [] : [[by, decision]],
		);
		expect(decisions).toEqual([
			["agent", "world pick"],
			["user", "world pick"],
			["agent", "carousel review"],
			["user", "carousel review"],
		]);
	});

	it("should lead to the user's pick when the opening already has an image", async () => {
		// GIVEN the opening drawn by image generate
		const { ctx, ports } = await ready();
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
		await run(generateImages(ctx, SLUG, { beat: "0" }), ports);

		// WHEN looks are offered
		const { nextSteps } = await offer(ctx, ports, "daylight,dream");

		// THEN the first step is the user's pick among them, and the post's own steps follow
		expect(nextSteps[0]).toMatchObject({
			by: "user",
			cli: expect.stringContaining(`world pick --post ${SLUG}`),
			note: expect.stringContaining("daylight, dream"),
		});
		// AND it says what picking the other look costs them: the approval they gave
		expect(nextSteps[0]?.note).toContain("Picking dream needs the script approved again.");
		// AND what follows is asked again after the pick, since the pick may undo the approval
		expect(nextSteps.slice(1)).toEqual([expect.objectContaining({ tool: "post_show" })]);
	});

	it("should lead to the price, not straight to the approval, when the script waits for it", async () => {
		// GIVEN a post whose opening has a picture and a prompt the user hasn't approved
		const { ctx, maker, ports } = await approvedWithPicture();
		await promptOpening(ctx, "grandma in the kitchen");

		// WHEN looks are offered, then offered again with a dry run
		const offered = await offer(ctx, ports, "daylight,dream");
		const drawnAlready = await offer(ctx, ports, "daylight,dream", true);

		// THEN post show, which says the price with the approval, follows the pick and the free run
		const POST_SHOW = { by: "agent", tool: "post_show", args: { post: SLUG } };
		expect(offered.nextSteps).toMatchObject([
			{ by: "user", cli: expect.stringContaining("world pick") },
			POST_SHOW,
		]);
		expect(drawnAlready.nextSteps).toMatchObject([{ tool: "world_offer" }, POST_SHOW]);

		// AND it follows other looks when the checker flagged every one
		await promptOpening(ctx, "grandma on the stairs");
		maker.flag.add(maker.submits.length + 1).add(maker.submits.length + 2);
		const flagged = await offer(ctx, ports, "daylight,dream");
		expect(flagged.nextSteps).toMatchObject([
			{ tool: "world_offer", args: { dryRun: true } },
			POST_SHOW,
		]);
	});

	it("should say what a pick undoes before the looks are paid for, and again after", async () => {
		// GIVEN an approved post in daylight, with beat 1's picture made
		const { ctx, ports } = await approvedWithPicture();

		// WHEN two other looks are estimated, then offered
		const estimate = await offer(ctx, ports, "dream,ink", true);
		const offered = await offer(ctx, ports, "dream,ink");

		// THEN both steps name the look now, the approval and the picture to pay for again
		const costs =
			"The post's look is daylight now. Picking dream or ink needs the script approved again. Picking dream or ink draws the picture of beat 1 again, at a new cost.";
		expect(estimate.nextSteps[0]?.note).toBe(
			`once the user has seen the estimate. Tell them first: ${costs}`,
		);
		expect(offered.nextSteps[0]?.note).toBe(
			`the user's decision, in their own terminal; the looks for the opening are dream, ink. ${costs}`,
		);
	});

	it("should name the pictures image generate would pay for again after a pick in the same world", async () => {
		// GIVEN beat 1 drawn from the opening, and looks offered with a model that draws differently
		const { ctx, maker, ports } = await approvedWithPicture({ continues: true });
		seedWorld(ctx, "plain", { style: "flat colour" });
		const drawsDifferently = fakePorts({
			imageMaker: { ...maker, download: () => Effect.succeed(fakeImageBytes("finer", 1)) },
		});
		const { nextSteps } = await offerWith(ctx, drawsDifferently, "fake-fine");

		// WHEN daylight, the post's own look, is picked
		await run(pick(ctx, "daylight"), ports);
		const estimate = await run(generateImages(ctx, SLUG, {}, true), ports);

		// THEN the step had said that beat 1 is drawn again, as image generate now plans
		expect(nextSteps[0]?.note).toContain(
			"Picking daylight or plain draws the picture of beat 1 again, at a new cost.",
		);
		expect(
			estimate.planned.filter((item) => item.action === "generate").map((item) => item.beat),
		).toEqual([1]);
	});

	it("should cost nothing to pick the opening's own picture, which the dry run says too", async () => {
		// GIVEN beat 1 drawn from the opening
		const { ctx, ports } = await approvedWithPicture({ continues: true });

		// WHEN that opening and dream are estimated
		const { nextSteps } = await offer(ctx, ports, "daylight,dream", true);

		// THEN only dream draws beat 1 again
		expect(nextSteps[0]?.note).toContain("Picking dream draws the picture of beat 1 again");
	});

	it("should say that any pick needs a new approval when the post has no look yet", async () => {
		// GIVEN an approved post in no world
		const { ctx, ports } = await ready();
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", ({ world: _, ...post }) => Effect.succeed(post)),
		);
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN looks are estimated
		const { nextSteps } = await offer(ctx, ports, "daylight,dream", true);

		// THEN it names no look the post has, and both offered ones as undoing the approval
		expect(nextSteps[0]?.note).toContain("The post has no look yet.");
		expect(nextSteps[0]?.note).toContain(
			"Picking daylight or dream needs the script approved again.",
		);
	});

	it("should say nothing of what a pick undoes when it undoes nothing", async () => {
		// GIVEN a post with no approval and no pictures
		const { ctx, ports } = await ready();

		// WHEN looks are estimated
		const { nextSteps } = await offer(ctx, ports, "daylight,dream", true);

		// THEN the step asks only for the estimate to be seen
		expect(nextSteps[0]?.note).toBe("once the user has seen the estimate");
	});

	it("should say before the price is accepted that a second pick needs the terminal", async () => {
		// GIVEN dream picked already
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		await run(pick(ctx, "dream"), ports);

		// WHEN another offer is estimated
		const { nextSteps } = await offer(ctx, ports, "daylight,ink", true);

		// THEN it says that the page won't list them
		expect(nextSteps[0]?.note).toMatch(/review page won't list these.*own terminal/);
	});

	it("should name this run's looks first, in its order, then those from before", async () => {
		// GIVEN daylight and dream offered
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");

		// WHEN ink and dream are offered
		const { nextSteps } = await offer(ctx, ports, "ink,dream");

		// THEN "the second one" is the second shown, and daylight is named as an earlier one
		expect(nextSteps[0]?.note).toContain("ink, dream; from before: daylight");
	});

	it("should name the pick once when it's the post's own next step", async () => {
		// GIVEN a storyteller post whose opening has no image
		const { ctx, ports } = await ready();

		// WHEN looks are offered
		const { nextSteps } = await offer(ctx, ports, "daylight,dream");

		// THEN there's one pick step
		expect(nextSteps.filter((step) => step.cli?.includes("world pick"))).toHaveLength(1);
		// AND it warns of no approval to lose, since the script has none
		expect(nextSteps[0]?.note).not.toContain("approved again");
	});

	it("should send a second pick to the terminal, since the page lists no looks after the first", async () => {
		// GIVEN dream picked already
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		await run(pick(ctx, "dream"), ports);

		// WHEN looks are offered again
		const { nextSteps } = await offer(ctx, ports, "daylight,ink");

		// THEN the pick is named with the terminal alone
		expect(nextSteps[0]?.cli).toContain("world pick");
		expect(nextSteps[0]?.note).toContain("terminal");
		expect(nextSteps[0]?.note).not.toContain("review page");
	});

	it("should lead to other looks, not the same ones again, when every look was flagged", async () => {
		// GIVEN a provider whose checker flags both looks
		const { ctx, maker, ports } = await ready();
		maker.flag.add(1).add(2);

		// WHEN they're offered, then one is picked
		const { nextSteps } = await offer(ctx, ports, "daylight,dream");
		const error = await runFailure(pick(ctx, "daylight"), ports);

		// THEN both say to offer other worlds or another model
		for (const step of [nextSteps[0], error.nextSteps?.[0]]) {
			expect(step).toMatchObject({ tool: "world_offer", args: { dryRun: true } });
			expect(step?.note).toMatch(/other worlds.*another model/);
		}
		expect(nextSteps.some((step) => step.cli?.includes("world pick"))).toBe(false);
	});

	it("should resume an interrupted look with world offer, at no cost", async () => {
		// GIVEN an offer cut short while its first look waits at the provider
		const { ctx, maker, ports } = await ready();
		maker.answer = "never";
		const waits = maker.waits;
		const fiber = Effect.runFork(
			worldOffer
				.run({ post: SLUG, name: "daylight,dream", model: undefined }, ctx, MODE)
				.pipe(Effect.provide(ports)),
		);
		await vi.waitUntil(() => maker.waits === waits + 1);
		await Effect.runPromise(Fiber.interrupt(fiber));
		maker.answer = "image";
		const sent = maker.submits.length;

		// WHEN the same looks are offered again
		await offer(ctx, ports, "daylight,dream");

		// THEN the saved look is fetched, not sent again, and both looks are offered
		expect((await offers(ctx)).map((attempt) => attempt.world).sort()).toEqual([
			"daylight",
			"dream",
		]);
		expect(maker.submits.length - sent).toBe(1);
	});
});

describe("world pick", () => {
	it.each([
		["with no one at a terminal", { interactive: false }],
		["in an agent's shell", { agentShell: "CLAUDECODE" }],
	])("should refuse %s, leaving the world as it was", async (_, where) => {
		// GIVEN offered looks
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");

		// WHEN a look is picked from there
		const error = await runFailure(pick({ ...ctx, ...where }, "dream"), ports);

		// THEN it needs the user's approval, and the post stays in daylight
		expect(error.code).toBe("needs-approval");
		expect((await Effect.runPromise(readPost(ctx, SLUG))).world).toBe("daylight");
	});

	it("should set the post's world and make the offer the opening's image", async () => {
		// GIVEN offered looks
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		const dream = (await offers(ctx)).find((attempt) => attempt.world === "dream");

		// WHEN the user picks dream
		await run(pick(ctx, "dream"), ports);

		// THEN the post is in dream, its opening shows that look, and the pick is recorded as theirs
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.world).toBe("dream");
		expect(post.beats?.items[0]?.image?.attempt).toBe(dream?.id);
		expect(post.lookPicked).toMatchObject({ world: "dream", attempt: dream?.id, via: "terminal" });
	});

	it("should refuse a look drawn from the opening's earlier prompt", async () => {
		// GIVEN offered looks, then a new prompt for the opening
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		await promptOpening(ctx, "grandma laughing");

		// WHEN dream is picked
		const error = await runFailure(pick(ctx, "dream"), ports);

		// THEN it is refused, pointing to a new offer, and the world stays
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("world offer");
		expect((await Effect.runPromise(readPost(ctx, SLUG))).world).toBe("daylight");
	});

	it("should offer looks again, and list none on the page, once the opening's prompt changed", async () => {
		// GIVEN looks offered for the opening, then a new prompt for it
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		await promptOpening(ctx, "grandma laughing");

		// WHEN the post is shown, and its card read
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);
		const view = await run(readPostView(ctx, SLUG), ports);

		// THEN the next step offers looks again, and the card has no look to pick
		expect(shown.nextSteps[0]?.tool).toBe("world_offer");
		expect(view.entries.map((entry) => entry.kind)).not.toContain("look");
	});

	it("should pick a look image generate drew, at no cost, and count it once as kept", async () => {
		// GIVEN the opening drawn in daylight by image generate, then offered twice beside dream
		const { ctx, maker, ports } = await ready();
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
		await run(generateImages(ctx, SLUG, { beat: "0" }), ports);
		await offer(ctx, ports, "daylight,dream");
		const { offered } = await offer(ctx, ports, "daylight,dream");

		// WHEN the user picks daylight
		const picked = await run(pick(ctx, "daylight"), ports);

		// THEN the opening shows the picture the offer showed, drawn and paid for once
		expect(offered[0]?.action).toBe("skip");
		expect(picked.file).toBe(offered[0]?.file);
		expect(maker.submits).toHaveLength(2);
		// AND reports count each look once, and daylight's as kept
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		const lines = await run(readHistory(ctx, SLUG));
		expect(
			recordsBy("world", [{ post, lines }]).map((row) => [row.world, row.attempts, row.kept]),
		).toEqual([
			["daylight", 1, 1],
			["dream", 1, 0],
		]);
	});

	it("should keep the picked picture's file when the opening was made again and the post archived", async () => {
		// GIVEN a look image generate drew, offered, picked, and the opening made again since
		const { ctx, ports } = await ready();
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
		await run(generateImages(ctx, SLUG, { beat: "0" }), ports);
		await offer(ctx, ports, "daylight,dream");
		const { file } = await run(pick(ctx, "daylight"), ports);
		await run(generateImages(ctx, SLUG, { beat: "0", reroll: true }), ports);

		// WHEN the post is archived
		await run(postArchive.run({ post: SLUG }, ctx, MODE), ports);

		// THEN the picture the user picked is still there
		expect(existsSync(file)).toBe(true);
	});

	it("should pick the look shown last when a world was offered with two models", async () => {
		// GIVEN looks offered with one model, then another, then the first again
		const { ctx, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		await offerWith(ctx, ports, "fake-fast");
		await offerWith(ctx, ports, "fake-fine");
		const { offered } = await offerWith(ctx, ports, "fake-fast");
		const listed = await looksOnPage(ctx, ports);

		// WHEN the user picks daylight
		const picked = await run(pick(ctx, "daylight"), ports);

		// THEN it's the picture they saw last, which the page listed too
		expect(picked.file).toBe(offered[0]?.file);
		expect(listed.find((look) => look.world === "daylight")?.id).toBe(picked.attempt);
		// AND the page says what it cost
		expect(listed.find((look) => look.world === "daylight")?.cost).toBe("$0.01");
	});

	it("should pick what was shown before a dry run with another model", async () => {
		// GIVEN looks offered with two models, the first's shown last, then the second's dry run
		const { ctx, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		await offerWith(ctx, ports, "fake-fine");
		const { offered } = await offerWith(ctx, ports, "fake-fast");
		await run(
			worldOffer.run({ post: SLUG, name: "daylight,plain", model: "fake-fine" }, ctx, {
				dryRun: true,
				confirmed: false,
			}),
			ports,
		);

		// WHEN the user picks daylight
		const picked = await run(pick(ctx, "daylight"), ports);

		// THEN the dry run, which showed nothing, changed nothing
		expect(picked.file).toBe(offered[0]?.file);
	});

	it("should pick the look shown, not one fetched later by an offer of other worlds", async () => {
		// GIVEN daylight shown, then offered with another model and cut short once paid for
		const { ctx, maker, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		const { offered } = await offerWith(ctx, ports, "fake-fast");
		maker.answer = "never";
		const waits = maker.waits;
		const fiber = Effect.runFork(
			worldOffer
				.run({ post: SLUG, name: "daylight,plain", model: "fake-fine" }, ctx, MODE)
				.pipe(Effect.provide(ports)),
		);
		await vi.waitUntil(() => maker.waits === waits + 1);
		await Effect.runPromise(Fiber.interrupt(fiber));
		maker.answer = "image";
		// AND an offer of dream and ink, which fetches that look and doesn't show it
		await offer(ctx, ports, "dream,ink");
		expect((await offers(ctx)).filter((attempt) => attempt.world === "daylight")).toHaveLength(2);

		// WHEN the user picks daylight
		const picked = await run(pick(ctx, "daylight"), ports);

		// THEN it's the picture they saw
		expect(picked.file).toBe(offered[0]?.file);
	});

	it.each(["image generate", "world offer"])(
		"should refuse a look %s drew that was flagged, saying so",
		async (drawnBy) => {
			// GIVEN daylight's look drawn and flagged, then offered beside dream
			const { ctx, maker, ports } = await ready();
			await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
			maker.flag.add(1);
			if (drawnBy === "image generate") await run(generateImages(ctx, SLUG, { beat: "0" }), ports);
			const { offered } = await offer(ctx, ports, "daylight,dream");

			// WHEN the user picks daylight
			const error = await runFailure(pick(ctx, "daylight"), ports);

			// THEN it's refused as the offer said, and dream is named as the one to pick
			expect(offered.map((look) => look.flagged)).toEqual([true, undefined]);
			expect(error.message).toContain("flagged");
			expect(error.fix).toContain("--name dream");
			// AND the page lists only dream
			expect((await looksOnPage(ctx, ports)).map((look) => look.world)).toEqual(["dream"]);
		},
	);

	it("should not fall back on an older look when the last one shown was flagged", async () => {
		// GIVEN daylight's look with one model, then flagged with another
		const { ctx, maker, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		await offerWith(ctx, ports, "fake-fast");
		// The first model's looks were requests 1 and 2, so 3 is daylight with the second.
		maker.flag.add(3);
		const { offered } = await offerWith(ctx, ports, "fake-fine");
		expect(offered[0]?.flagged).toBe(true);

		// WHEN the user picks daylight
		const error = await runFailure(pick(ctx, "daylight"), ports);

		// THEN it's refused, and the page doesn't list the older one either
		expect(error.message).toContain("flagged");
		expect((await looksOnPage(ctx, ports)).map((look) => look.world)).toEqual(["plain"]);
	});

	it("should name the same looks in post show, on the page and to pick", async () => {
		// GIVEN looks offered in daylight, dream and ink, ink's flagged
		const { ctx, maker, ports } = await ready();
		maker.flag.add(3);
		await offer(ctx, ports, "daylight,dream,ink");

		// WHEN the post is shown, its card read, and ink picked
		const listed = (await looksOnPage(ctx, ports)).map((look) => look.world);
		const step = (await run(postShow.run({ post: SLUG }, ctx, MODE), ports)).nextSteps[0];
		const error = await runFailure(pick(ctx, "ink"), ports);

		// THEN all three name daylight and dream only
		expect(listed).toEqual(["daylight", "dream"]);
		expect(step?.note).toContain("daylight, dream");
		expect(error.fix).toContain("--name daylight");
	});

	it("should be the only way to choose a picture that was tried, then offered", async () => {
		// GIVEN the opening tried in daylight and plain, both listed to judge, then offered as looks
		const { ctx, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
		await run(generateImages(ctx, SLUG, { beat: "0", try: true, world: "daylight,plain" }), ports);
		const tried = await attemptsOnPage(ctx, ports);
		expect(tried).toHaveLength(2);
		await offer(ctx, ports, "daylight,plain");

		// WHEN the page lists the post, and one is picked as an attempt
		const looks = (await looksOnPage(ctx, ports)).map((look) => look.id);
		const judged = await attemptsOnPage(ctx, ports);
		const { board } = await cardOf(ctx, ports);
		const error = await runFailure(
			attemptPick.run({ post: SLUG, attempt: tried[0] ?? "" }, ctx, MODE),
			ports,
		);

		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE), ports);

		// THEN post history marks both as looks, for world pick
		expect(history.beats[0]?.attempts.map((attempt) => attempt.offeredIn)).toEqual([
			"daylight",
			"plain",
		]);
		expect(history.pickLook).toContain("world pick");
		// AND the page lists each picture once, as a look
		expect([...looks].sort()).toEqual([...tried].sort());
		expect(judged).toEqual([]);
		expect(board[0]?.attempts).toEqual([]);
		// AND attempt pick points to world pick
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("world pick");
	});

	it.each([
		["the look is picked", (ctx: Context) => Effect.asVoid(pick(ctx, "dream"))],
		[
			"the prompt changes",
			(ctx: Context) => Effect.asVoid(Effect.promise(() => promptOpening(ctx, "a cat"))),
		],
	])("should leave a tried picture among the attempts again once %s", async (_, settle) => {
		// GIVEN the opening tried in daylight, then offered beside dream
		const { ctx, ports } = await ready();
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
		await run(generateImages(ctx, SLUG, { beat: "0", try: true, world: "daylight" }), ports);
		const tried = await attemptsOnPage(ctx, ports);
		await offer(ctx, ports, "daylight,dream");

		// WHEN no look waits for a pick any more
		await run(settle(ctx), ports);

		// THEN the page lists it to judge, as before the offer
		expect(await attemptsOnPage(ctx, ports)).toEqual(tried);
	});

	it("should ask the user to confirm the picture, not only the command", async () => {
		// GIVEN offered looks, and a terminal that notes what it's asked
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		const asked: Array<string> = [];
		const asking: Context = {
			...ctx,
			confirmDecision: (question) =>
				Effect.promise(async () => {
					asked.push(question);
					return "yes" as const;
				}),
		};

		// WHEN one is picked
		const { file } = await run(pick(asking, "dream"), ports);

		// THEN the question names the look, its model and its picture
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain(`dream's look, drawn by fake-cast: ${file}`);
	});

	it("should mark in post history the looks that can be picked now", async () => {
		// GIVEN daylight and plain offered with one model, then another
		const { ctx, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		await offerWith(ctx, ports, "fake-fast");
		await offerWith(ctx, ports, "fake-fine");

		// WHEN the history is read
		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE), ports);

		// THEN all four were offered, and only the last shown in each are on offer
		const attempts = history.beats[0]?.attempts ?? [];
		expect(attempts.map((a) => [a.model, a.offeredIn, a.onOffer])).toEqual([
			["fake-fast", "daylight", false],
			["fake-fast", "plain", false],
			["fake-fine", "daylight", true],
			["fake-fine", "plain", true],
		]);
	});

	it("should save nothing when another look was offered while the user was asked", async () => {
		// GIVEN looks offered with one model, and another model's offered while the terminal asks
		const { ctx, ports } = await ready();
		seedWorld(ctx, "plain", { style: "flat colour" });
		await offerWith(ctx, ports, "fake-fast");
		const asking: Context = {
			...ctx,
			confirmDecision: () =>
				Effect.promise(async () => {
					await offerWith(ctx, ports, "fake-fine");
					return "yes" as const;
				}),
		};

		// WHEN the user picks daylight and says yes
		const error = await runFailure(pick(asking, "daylight"), ports);

		// THEN it's refused, saying why, and nothing was picked
		expect(error.code).toBe("stale");
		expect(error.message).toContain("while you were asked");
		expect((await Effect.runPromise(readPost(ctx, SLUG))).lookPicked).toBeUndefined();
	});

	it("should refuse a look whose picture is gone, saving nothing", async () => {
		// GIVEN offered looks, and daylight's picture deleted
		const { ctx, ports } = await ready();
		const { offered } = await offer(ctx, ports, "daylight,dream");
		rmSync(offered[0]?.file ?? "");

		// WHEN the user picks daylight
		const error = await runFailure(pick(ctx, "daylight"), ports);

		// THEN it's refused, pointing to a dry run that prices it again
		expect(error.code).toBe("not-found");
		expect(error.nextSteps?.[0]).toMatchObject({ tool: "world_offer", args: { dryRun: true } });
		expect((await Effect.runPromise(readPost(ctx, SLUG))).lookPicked).toBeUndefined();
	});

	it("should refuse a look last shown for another prompt, even a later one", async () => {
		// GIVEN looks offered, offered again for a new prompt, then the first prompt put back
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		await promptOpening(ctx, "grandma laughing");
		await offer(ctx, ports, "daylight,dream");
		await promptOpening(ctx, "grandma at the window");

		// WHEN the user picks daylight, then the looks are offered again and it's picked
		const error = await runFailure(pick(ctx, "daylight"), ports);
		const again = await offer(ctx, ports, "daylight,dream");
		const picked = await run(pick(ctx, "daylight"), ports);

		// THEN it's refused for its other prompt, and offering again is free and settles it
		expect(error.message).toContain("another prompt");
		expect(again.estimateUsd).toBe(0);
		expect(picked.file).toBe(again.offered[0]?.file);
	});

	it("should refuse a world that wasn't offered", async () => {
		// GIVEN looks offered in daylight and dream
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");

		// WHEN ink is picked
		const error = await runFailure(pick(ctx, "ink"), ports);

		// THEN it fails with usage, naming what was offered
		expect(error.code).toBe("usage");
		expect(error.message).toContain("daylight, dream");
	});

	it("should leave offers to world pick, not attempt pick", async () => {
		// GIVEN offered looks
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		const [first] = await offers(ctx);

		// WHEN one is picked as an attempt
		const error = await runFailure(
			attemptPick.run({ post: SLUG, attempt: first?.id ?? "" }, ctx, MODE),
			ports,
		);

		// THEN it is refused, pointing to world pick and saying what that changes
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("whole video");
		expect(error.fix).toContain("world pick");
	});

	it("should reuse the picked look once the script is approved", async () => {
		// GIVEN dream picked from the offer, and the script approved as it stands
		const { ctx, ports } = await ready();
		await offer(ctx, ports, "daylight,dream");
		await run(pick(ctx, "dream"), ports);
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN the images are estimated
		const estimate = await run(generateImages(ctx, SLUG, {}, true), ports);

		// THEN the opening isn't counted: its look is already paid for
		expect(
			estimate.planned.filter((item) => item.action === "generate").map((item) => item.beat),
		).toEqual([1]);
	});

	it("should make the opening again when it names an approved character", async () => {
		// GIVEN an opening that names grandma, dream picked, and the script approved with her pictures
		const { ctx, ports } = await ready({ characters: ["grandma"] });
		seedCharacter(ctx, "grandma", "front");
		await offer(ctx, ports, "daylight,dream");
		await run(pick(ctx, "dream"), ports);
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN the images are estimated
		const estimate = await run(generateImages(ctx, SLUG, {}, true), ports);

		// THEN the opening is made again, with grandma's picture, and the offer stays an attempt
		const opening = estimate.planned.find((item) => item.beat === 0);
		expect([opening?.action, opening?.pictures]).toEqual(["generate", 3]);
	});
});
