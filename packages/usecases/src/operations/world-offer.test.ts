// `world offer` and `world pick`: looks offered for a story's opening before its script is
// approved, spending as the post's own, and the user's pick of one, reused once approved.

import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect, Fiber } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { readLedger } from "../ledger.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { readPostView } from "../review-page/view.ts";
import { seedCharacter } from "../test/characters.ts";
import { testContext } from "../test/context.ts";
import { fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages } from "../test/images.ts";
import { seedPost } from "../test/posts.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { attemptPick } from "./attempt.ts";
import { fetchSavedFix } from "./image-requests.ts";
import { postShow } from "./post-show.ts";
import { scriptApprove } from "./script.ts";
import { worldOffer, worldPick } from "./world-offer.ts";

const SLUG = "2026-12-12-grandma";
const MODE = { dryRun: false, confirmed: true } as const;

/** A storyteller post with prompts and no approval, and three worlds, two with pictures. */
const ready = async ({
	characters,
	config = { image: { model: "fake-cast" } },
}: {
	characters?: ReadonlyArray<string>;
	config?: Context["config"];
} = {}) => {
	const ctx = testContext({ config });
	seedWorld(ctx, "daylight", { style: "soft daylight" });
	seedWorld(ctx, "dream", { style: "pastel haze" });
	seedWorld(ctx, "ink", { style: "ink wash" });
	seedWorldPictures(ctx, "dream", "cloud", "moon");
	seedWorldPictures(ctx, "ink", "brush");
	await seedPost(ctx, SLUG, {
		mode: "storyteller",
		world: "daylight",
		script: { file: "script.md", hash: "s" },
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
				{ index: 1, start: 2, end: 4, text: "two", prompt: "the garden" },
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
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (beat) =>
						beat.index === 0 ? { ...beat, prompt: "grandma laughing" } : beat,
					),
				),
			),
		);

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
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (beat) =>
						beat.index === 0 ? { ...beat, prompt: "grandma laughing" } : beat,
					),
				),
			),
		);

		writeFileSync(join(postDir(ctx, SLUG), "script.md"), "A short story.\n");

		// WHEN the post is shown, and its card read
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);
		const view = await run(readPostView(ctx, SLUG), ports);

		// THEN the next step offers looks again, and the card has no look to pick
		expect(shown.nextSteps[0]?.tool).toBe("world_offer");
		expect(view.entries.map((entry) => entry.kind)).not.toContain("look");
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

		// THEN it is refused, pointing to world pick
		expect(error.code).toBe("conflict");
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
