import { rmSync } from "node:fs";
import type { Context } from "@shorts-studio/manifest";
import {
	type Beat,
	freshnessOf,
	mapBeats,
	postDir,
	readPost,
	updatePost,
	worldFile,
} from "@shorts-studio/manifest";
import { historyOf, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readLedger } from "../ledger.ts";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages, type ImageFlags, leaveRequestSaved } from "../test/images.ts";
import { readyForImages, seedPost } from "../test/posts.ts";
import { macThatSays } from "../test/signed.ts";
import { expectValidStep, pageThenTerminal } from "../test/steps.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { attemptPick, attemptReport } from "./attempt.ts";
import { postHistory } from "./post-history.ts";
import { postShow } from "./post-show.ts";
import { scriptApprove } from "./script.ts";
import { worldAdd } from "./world.ts";
import { worldFrom } from "./world-make.ts";

const SLUG = "2026-11-04-worlds";
const MODE = { dryRun: false, confirmed: true } as const;

/** Models config.json adds: one that takes a negative prompt, one that reads exclusions. */
const NEGATIVE_MODEL = {
	"fake-negative": {
		provider: "fake-images",
		job: "image",
		endpoint: "fake/negative",
		billedBy: "image",
		usdPerUnit: 0.03,
		priceChecked: "2026-11-01",
		negativePrompt: "negative_prompt",
	},
	"fake-exclude": {
		provider: "fake-images",
		job: "image",
		endpoint: "fake/exclude",
		billedBy: "image",
		usdPerUnit: 0.03,
		priceChecked: "2026-11-01",
		avoid: "exclude",
	},
} as const;

/**
 * Two beats with prompts in a post in `world`, the brand's style "film grain", and the script
 * approved by the user as it stands, worlds and pictures included.
 */
const ready = async ({
	world = "daylight",
	ctx = testContext({
		brand: { imagePrompt: { suffix: "film grain" } },
		config: { models: NEGATIVE_MODEL },
	}),
	maker = fakeImageMaker(),
}: {
	world?: string;
	ctx?: Context;
	maker?: FakeImageMaker;
} = {}) => {
	seedWorld(ctx, "daylight", { style: "soft daylight", avoid: ["text", "logos"] });
	seedWorld(ctx, "dream", { style: "pastel haze", model: "fake-fine" });
	const { script, beats } = readyForImages();
	await seedPost(ctx, SLUG, {
		...(script === undefined ? {} : { script }),
		...(beats === undefined ? {} : { beats }),
		world,
	});
	await approve(ctx);
	return { ctx, maker, ports: fakePorts({ imageMaker: maker }) };
};

const approve = (ctx: Context) => run(scriptApprove.run({ post: SLUG }, ctx, MODE));

const generate = (ctx: Context, ports: ReturnType<typeof fakePorts>, flags: ImageFlags = {}) =>
	run(generateImages(ctx, SLUG, flags), ports);

const dryRun = (ctx: Context, ports: ReturnType<typeof fakePorts>, flags: ImageFlags = {}) =>
	run(generateImages(ctx, SLUG, flags, true), ports);

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

const moveBeat = (ctx: Context, index: number, world: string) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed(mapBeats(post, (b) => (b.index === index ? { ...b, world } : b))),
		),
	);

describe("a broken world repaired", () => {
	it("should keep the approval and every image, whatever the repair did to its words", async () => {
		// GIVEN an approved post whose images were made in daylight, with a picture, its file broken
		// since: another style, misspelt, and no avoid list
		const ctx = testContext({ brand: { imagePrompt: { suffix: "film grain" } } });
		seedWorldPictures(ctx, "daylight", "sky");
		const { maker, ports } = await ready({ ctx });
		await generate(ctx, ports, { model: "fake-cast" });
		seedWorld(ctx, "daylight", { stile: "hard noon light" });

		// WHEN its repair is shown and saved
		const add = (input: object) =>
			run(worldAdd.run({ name: "daylight", ...input } as never, ctx, MODE));
		const { repair } = await add({ repair: "show" });
		await add({ repair: "save", repairHash: repair?.repairHash });

		// THEN nothing is made or approved again, as the repair said
		expect(repair?.effects).toMatch(/^Images already made stay, and no script needs approving/);
		const dry = await dryRun(ctx, ports, { model: "fake-cast" });
		expect(dry.planned.map(({ action }) => action)).toEqual(["skip", "skip"]);
		// AND the approval still lets a new image go out, in the repaired style
		await generate(ctx, ports, { beat: "0", reroll: true, model: "fake-cast" });
		expect(maker.submits.at(-1)?.prompt).toContain("Style: hard noon light.");
	});
});

describe("a deleted world made again", () => {
	it("should find its avoid list and model in post history, when the model was sent the list", async () => {
		// GIVEN an image made in daylight, which avoids text and logos, by a model that's sent the list
		const { ctx, ports } = await ready();
		await generate(ctx, ports, { beat: "0", model: "fake-exclude" });
		await generate(ctx, ports, { beat: "1" });
		rmSync(worldFile(ctx, "daylight"));

		// WHEN its history is read
		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE));

		// THEN that image has both, and the one whose model wasn't sent the list says nothing of it
		expect(history.beats[0]?.attempts[0]).toMatchObject({
			model: "fake-exclude",
			avoid: ["text", "logos"],
		});
		expect(history.beats[1]?.attempts[0]).not.toHaveProperty("avoid");
	});

	it("should get its style from post history, and need no image made again", async () => {
		// GIVEN a post whose images were made in daylight, which was then deleted
		const { ctx, ports } = await ready();
		await generate(ctx, ports);
		const before = await run(postShow.run({ post: SLUG }, ctx, MODE));
		rmSync(worldFile(ctx, "daylight"));

		// WHEN its history is read, and the world made again with the style that was its own
		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE));
		await run(worldAdd.run({ name: "daylight", style: "soft daylight" } as never, ctx, MODE));

		// THEN each attempt has the world, and its style with the brand's after it
		expect(history.beats.map(({ attempts }) => attempts[0])).toEqual([
			expect.objectContaining({ world: "daylight", style: "soft daylight, film grain" }),
			expect.objectContaining({ world: "daylight", style: "soft daylight, film grain" }),
		]);
		// AND the post goes on as before, with every image kept
		const after = await run(postShow.run({ post: SLUG }, ctx, MODE));
		expect(after.nextSteps).toEqual(before.nextSteps);
		const dry = await dryRun(ctx, ports);
		expect(dry.planned.map(({ action }) => action)).toEqual(["skip", "skip"]);
	});
});

describe("image generate in a world", () => {
	it("should send the beat's prompt, then the world's style and the brand's, each a sentence", async () => {
		// GIVEN a post in daylight, which avoids text and logos, made with fake-fast, which reads
		// neither a negative prompt nor exclusions
		const { ctx, maker, ports } = await ready();

		// WHEN its images are made, after a dry run
		const dry = await dryRun(ctx, ports);
		await generate(ctx, ports);

		// THEN each prompt is sentences, naming neither text nor logos, and the dry run says the
		// avoid list was left out
		expect(maker.submits.map((s) => s.prompt)).toEqual([
			"a red door. Style: soft daylight. film grain.",
			"a blue sky. Style: soft daylight. film grain.",
		]);
		expect(dry.planned[0]).toMatchObject({ world: "daylight", avoid: "omitted" });
	});

	it("should record the avoid list on an image only when its model got it", async () => {
		// GIVEN a post in daylight, which avoids text and logos
		const { ctx, ports } = await ready();

		// WHEN beat 0 is made with fake-fast, which gets no avoid list, and beat 1 with fake-exclude
		await generate(ctx, ports, { beat: "0" });
		await generate(ctx, ports, { beat: "1", model: "fake-exclude" });

		// THEN beat 0's attempt records its world without the list, and beat 1's with it
		const attempts = historyOf(postDir(ctx, SLUG)).flatMap((line) =>
			line.type === "attempt" ? [line] : [],
		);
		const first = attempts.find((attempt) => attempt.beat === 0);
		const second = attempts.find((attempt) => attempt.beat === 1);
		expect(first).toMatchObject({ world: "daylight" });
		expect(first).not.toHaveProperty("avoid");
		expect(second).toMatchObject({ world: "daylight", avoid: ["text", "logos"] });
	});

	it("should end the prompt with what to leave out for a model that reads exclusions", async () => {
		// GIVEN a post in daylight, which avoids text and logos
		const { ctx, maker, ports } = await ready();

		// WHEN its images are made with a model whose entry reads exclusions
		const dry = await dryRun(ctx, ports, { model: "fake-exclude" });
		await generate(ctx, ports, { model: "fake-exclude" });

		// THEN the dry run says so, and the prompt ends with a "Leave out:" sentence
		expect(dry.planned[0]).toMatchObject({ world: "daylight", avoid: "exclude" });
		expect(maker.submits[0]?.prompt).toBe(
			"a red door. Style: soft daylight. film grain. Leave out: text, logos.",
		);
		expect(maker.submits[0]).not.toHaveProperty("negativePrompt");
	});

	it("should send the avoid list as the negative prompt to a model that takes one", async () => {
		// GIVEN a post in daylight
		const { ctx, maker, ports } = await ready();

		// WHEN its images are made with a model whose entry names a negative-prompt field
		const dry = await dryRun(ctx, ports, { model: "fake-negative" });
		await generate(ctx, ports, { model: "fake-negative" });

		// THEN the dry run says so, and the avoid list goes there, not in the prompt
		expect(dry.planned[0]).toMatchObject({ world: "daylight", avoid: "negative" });
		expect(maker.submits[0]).toMatchObject({
			prompt: "a red door. Style: soft daylight. film grain.",
			negativePrompt: "text, logos",
		});
	});

	it("should price each beat at its own world's model", async () => {
		// GIVEN a post in daylight, with beat 1 in dream, which prefers fake-fine
		const { ctx, ports } = await ready();
		await moveBeat(ctx, 1, "dream");
		await approve(ctx);

		// WHEN the run is planned
		const dry = await dryRun(ctx, ports);

		// THEN beat 0 is priced at the configured fake-fast, and beat 1 at fake-fine
		expect(dry.planned.map((p) => [p.beat, p.model, p.estimateUsd])).toEqual([
			[0, "fake-fast", 0.01],
			[1, "fake-fine", 0.05],
		]);
		expect(dry.models).toEqual(["fake-fast", "fake-fine"]);
	});

	it("should stop, before anything is reserved, when the post's world is gone", async () => {
		// GIVEN a post in daylight, whose file is then deleted
		const { ctx, ports } = await ready();
		rmSync(worldFile(ctx, "daylight"));

		// WHEN its images are made
		const error = await runFailure(generateImages(ctx, SLUG), ports);

		// THEN it stops naming the world, nothing is spent, and post show still works
		expect(error.code).toBe("not-found");
		expect(error.message).toContain("daylight");
		expect(error.nextSteps?.[0]).toMatchObject({
			by: "user",
			note: `the user restores ${worldFile(ctx, "daylight")}: the world daylight is gone`,
		});
		expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);
		expect(shown.worlds?.[0]?.problem).toContain("daylight");
	});
});

describe("a world's reference pictures", () => {
	it("should stop the run when a picture is added after the approval", async () => {
		// GIVEN an approved post in daylight, whose world then gets a picture
		const { ctx, ports } = await ready();
		seedWorldPictures(ctx, "daylight", "window");

		// WHEN its images are made
		const error = await runFailure(generateImages(ctx, SLUG, { model: "fake-cast" }), ports);

		// THEN it needs the user's approval, naming the world, and nothing is reserved
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("daylight");
		expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
	});

	it("should send the user to the page first, on a computer that can ask them there", async () => {
		// GIVEN the same, on a Mac
		const mac = macThatSays({ answer: "yes" });
		const { ctx, ports } = await ready({ ctx: testContext({ ownerPrompt: mac.ownerPrompt }) });
		seedWorldPictures(ctx, "daylight", "window");

		// WHEN its images are made
		const error = await runFailure(generateImages(ctx, SLUG, { model: "fake-cast" }), ports);

		// THEN the agent starts the page on the post, or the user approves in their terminal
		expect(error.nextSteps).toEqual(pageThenTerminal(SLUG));
		expect(mac.asked).toEqual([]);
	});

	it("should send the approved pictures, and refuse a model that takes none before reserving", async () => {
		// GIVEN a post in daylight, which has a picture, approved with it
		const ctx = testContext({ config: { models: NEGATIVE_MODEL } });
		seedWorldPictures(ctx, "daylight", "window");
		const { maker, ports } = await ready({ ctx });

		// WHEN its images are made with fake-fast, which takes no pictures, then with fake-cast
		const refused = await runFailure(generateImages(ctx, SLUG), ports);
		await generate(ctx, ports, { model: "fake-cast" });

		// THEN fake-fast is refused, naming the world, with nothing reserved before fake-cast ran
		expect(refused.code).toBe("usage");
		expect(refused.message).toContain("world daylight");
		// AND fake-cast gets the picture with each beat
		expect(maker.submits.map((s) => s.pictures.length)).toEqual([1, 1]);
		expect((await postOf(ctx)).beats?.items[0]?.image?.references).toEqual([
			{ world: "daylight", hash: expect.any(String) },
		]);
	});

	it("should need approval again when a beat moves to another world", async () => {
		// GIVEN an approved post in daylight
		const { ctx, ports } = await ready();

		// WHEN beat 1 moves to dream, and its images are made
		await moveBeat(ctx, 1, "dream");
		const error = await runFailure(generateImages(ctx, SLUG), ports);

		// THEN it needs the user's approval, naming the moved beat
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("the world of beat 1");
	});
});

describe("a plain run never pays again for a current image", () => {
	it.each([
		[
			"the world's style",
			(ctx: Context) => seedWorld(ctx, "daylight", { style: "harsh noon light" }),
			(ctx: Context) => ctx,
		],
		[
			"the brand's style",
			() => undefined,
			(ctx: Context) => ({ ...ctx, brand: { imagePrompt: { suffix: "oil painting" } } }),
		],
		[
			"the configured model",
			() => undefined,
			(ctx: Context) => ({ ...ctx, config: { ...ctx.config, image: { model: "fake-fine" } } }),
		],
	] as const)("should skip every beat after a change to %s", async (_, edit, later) => {
		// GIVEN a post in daylight whose images are made
		const { ctx, maker, ports } = await ready();
		await generate(ctx, ports);

		// WHEN that changes, and the images are planned and made again
		edit(ctx);
		const after = later(ctx);
		const dry = await dryRun(after, ports);
		await generate(after, ports);

		// THEN every beat is skipped, and nothing new is bought
		expect(dry.planned.map((p) => p.action)).toEqual(["skip", "skip"]);
		expect(maker.submits).toHaveLength(2);
	});

	it("should fetch a request saved before the world's style changed, buying nothing new", async () => {
		// GIVEN beat 0's request paid for and not fetched, then the world's style edited
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0" });
		seedWorld(ctx, "daylight", { style: "harsh noon light" });

		// WHEN beat 0 is generated again
		await generate(ctx, ports, { beat: "0" });

		// THEN the saved request becomes its image, and only one request was ever sent
		expect(maker.submits).toHaveLength(1);
		const beat = (await postOf(ctx)).beats?.items[0];
		expect(beat?.pending).toBeUndefined();
		expect(beat?.image).toBeDefined();
	});

	it("should name, in post show, the beats made with the world's older style", async () => {
		// GIVEN a post in daylight whose images are made, then a new style for daylight
		const { ctx, ports } = await ready();
		await generate(ctx, ports);
		seedWorld(ctx, "daylight", { style: "harsh noon light" });

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN both beats are named, with the reroll dry run, and the script stays approved
		expect(shown.worlds?.[0]).toMatchObject({ name: "daylight", restyled: [0, 1] });
		const text = postShow.render?.(shown) ?? "";
		expect(text).toContain(`image generate --post ${SLUG} --beat 0,1 --reroll --dry-run`);
		expect(text).toContain("script: approved");
	});
});

describe("image generate --try --world", () => {
	it("should make one image per world beside each beat's current one", async () => {
		// GIVEN a post in daylight whose images are made
		const { ctx, maker, ports } = await ready();
		await generate(ctx, ports);
		const before = (await postOf(ctx)).beats?.items[0]?.image;

		// WHEN beat 0 is tried in daylight and dream
		const tried = await generate(ctx, ports, { beat: "0", try: true, world: "daylight,dream" });

		// THEN only dream needs a new image, made with dream's model, and beat 0's image stays
		expect(tried.planned.map((p) => [p.world, p.model, p.action])).toEqual([
			["daylight", "fake-fast", "skip"],
			["dream", "fake-fine", "generate"],
		]);
		expect(maker.submits.at(-1)?.prompt).toBe("a red door. Style: pastel haze. film grain.");
		expect((await postOf(ctx)).beats?.items[0]?.image).toEqual(before);

		// AND attempt report counts the attempts per world
		const report = await run(
			attemptReport.run({ by: "world", post: SLUG, experiment: undefined }, ctx, MODE),
			ports,
		);
		expect(report.rows.map((row) => [row.world, row.attempts])).toEqual([
			["daylight", 2],
			["dream", 1],
		]);
	});

	it("should refuse a world whose pictures the post never approved", async () => {
		// GIVEN a post in daylight, and dream with a picture
		const { ctx, ports } = await ready();
		seedWorldPictures(ctx, "dream", "cloud");

		// WHEN beat 0 is tried in dream
		const error = await runFailure(
			generateImages(ctx, SLUG, { beat: "0", try: true, world: "dream", model: "fake-cast" }),
			ports,
		);

		// THEN it says approving can't cover dream, and offers to move a beat there instead
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("No beat of");
		expect(error.nextSteps).toEqual([
			expect.objectContaining({ by: "agent", tool: "beat_set", fill: ["beat"] }),
		]);
		for (const step of error.nextSteps ?? []) expectValidStep(step, "image generate --try");
	});

	it("should refuse --world without --try", async () => {
		// GIVEN a post in daylight
		const { ctx, ports } = await ready();

		// WHEN its images are made with --world dream and no --try
		const error = await runFailure(generateImages(ctx, SLUG, { world: "dream" }), ports);

		// THEN it's a usage error pointing at --try and beat set
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--try");
	});
});

describe("world from", () => {
	const from = (ctx: Context, ports: ReturnType<typeof fakePorts>, model?: string) =>
		run(
			worldFrom.run({ post: SLUG, beat: 0, name: "kept", style: undefined, model }, ctx, MODE),
			ports,
		);

	it("should keep the image's world style and model, and the image when the model takes pictures", async () => {
		// GIVEN beat 0 made in daylight with fake-cast, which takes reference pictures
		const { ctx, ports } = await ready();
		await generate(ctx, ports, { beat: "0", model: "fake-cast" });

		// WHEN a world is made from it
		const made = await from(ctx, ports);

		// THEN it keeps daylight's style without the brand's, prefers fake-cast, and holds the image
		expect(made.world).toEqual({ style: "soft daylight", model: "fake-cast" });
		expect(made.picture).toBeDefined();
		expect(made.pictureNote).toBeUndefined();
	});

	it("should keep no picture for a model that takes none, naming those that do", async () => {
		// GIVEN beat 0 made in daylight with fake-fast, which takes no reference pictures
		const { ctx, ports } = await ready();
		await generate(ctx, ports, { beat: "0" });

		// WHEN a world is made from it
		const made = await from(ctx, ports);

		// THEN it prefers fake-fast and keeps the style, holds no picture, and names fake-cast
		expect(made.world).toEqual({ style: "soft daylight", model: "fake-fast" });
		expect(made.picture).toBeUndefined();
		expect(made.pictureNote).toContain("fake-cast");
	});
});

describe("a beat moved to another world", () => {
	it("should get a new image in its new world once the user approves the move", async () => {
		// GIVEN a post in daylight whose images are made
		const { ctx, maker, ports } = await ready();
		await generate(ctx, ports);

		// WHEN beat 1 moves to dream, the user approves, and the images are made again
		await moveBeat(ctx, 1, "dream");
		await approve(ctx);
		const dry = await dryRun(ctx, ports);
		await generate(ctx, ports);

		// THEN only beat 1 is made again, in dream's style and with dream's model
		expect(dry.planned.map((p) => [p.beat, p.action])).toEqual([
			[0, "skip"],
			[1, "generate"],
		]);
		expect(maker.submits.at(-1)?.prompt).toBe("a blue sky. Style: pastel haze. film grain.");
		expect((await postOf(ctx)).beats?.items[1]?.image?.world).toBe("dream");
	});
});

describe("attempt pick of a try made in another world", () => {
	it("should take the try, with its world's pictures, and move the beat into that world", async () => {
		// GIVEN a post in daylight, and dream with a picture, both approved for the post's beats
		const ctx = testContext({ brand: { imagePrompt: { suffix: "film grain" } } });
		seedWorldPictures(ctx, "dream", "cloud");
		const { maker, ports } = await ready({ ctx });
		await moveBeat(ctx, 1, "dream");
		await approve(ctx);
		await generate(ctx, ports, { model: "fake-cast" });

		// WHEN beat 0 is tried in dream with fake-cast, and the user picks that try
		await generate(ctx, ports, { beat: "0", try: true, world: "dream", model: "fake-cast" });
		const tried = historyOf(postDir(ctx, SLUG)).filter(
			(line) => line.type === "attempt" && line.tried === true,
		);
		const id = tried[0]?.type === "attempt" ? tried[0].id : "";
		await run(attemptPick.run({ post: SLUG, attempt: id }, ctx, MODE), ports);

		// THEN beat 0 shows the dream try, sent with dream's picture, and the beat is now in dream
		const beat = (await postOf(ctx)).beats?.items[0];
		expect(beat?.image?.attempt).toBe(id);
		expect(beat?.world).toBe("dream");
		expect(maker.submits.at(-1)?.pictures).toHaveLength(1);
		// AND the move needs the user's approval before the next images
		const error = await runFailure(generateImages(ctx, SLUG), ports);
		expect(error.message).toContain("the world of beat 0");
	});
});

describe("review fixes", () => {
	it("should count a moved beat's image as out of date, as image generate does", async () => {
		// GIVEN a post in daylight whose images are made, then beat 1 moved to dream and approved
		const { ctx, ports } = await ready();
		await generate(ctx, ports);
		await moveBeat(ctx, 1, "dream");
		await approve(ctx);

		// WHEN what's out of date is read, as post show and its next steps read it
		const fresh = await run(freshnessOf(ctx, await postOf(ctx)), ports);

		// THEN beat 1's image needs making again, and beat 0's doesn't
		expect(fresh.images).toEqual([{ beat: 1, imported: false, why: "changed" }]);
	});

	it("should offer a misspelt try world back as a dry run of the whole list", async () => {
		// GIVEN a post in daylight
		const { ctx, ports } = await ready();

		// WHEN beat 0 is tried in daylight and "drem"
		const error = await runFailure(
			generateImages(ctx, SLUG, { beat: "0", try: true, world: "daylight,drem" }, true),
			ports,
		);

		// THEN the step it offers is a dry run of both worlds, which spends nothing
		expect(error.nextSteps?.[0]?.args).toMatchObject({ world: "daylight,dream", dryRun: true });
		expect(error.nextSteps?.[0]?.args).not.toHaveProperty("yes");
	});

	it("should still fetch a paid request after its world's pictures changed", async () => {
		// GIVEN beat 0's request paid for and not fetched, then a picture added to daylight
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0" });
		seedWorldPictures(ctx, "daylight", "window");

		// WHEN beat 0 is generated again
		await generate(ctx, ports, { beat: "0" });

		// THEN the paid image is fetched as beat 0's, and nothing new is sent
		expect(maker.submits).toHaveLength(1);
		expect((await postOf(ctx)).beats?.items[0]?.image).toBeDefined();
		// AND a run that would send a new request still needs the user's approval
		const error = await runFailure(generateImages(ctx, SLUG, { beat: "1" }), ports);
		expect(error.code).toBe("needs-approval");
	});

	it("should still fetch a paid request after its world's file is gone", async () => {
		// GIVEN beat 0's request paid for and not fetched, then daylight's file deleted
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0" });
		rmSync(worldFile(ctx, "daylight"));

		// WHEN beat 0 is generated again
		await generate(ctx, ports, { beat: "0" });

		// THEN the paid image is fetched, and beat 1, which needs a new request, still stops
		expect((await postOf(ctx)).beats?.items[0]?.image).toBeDefined();
		const error = await runFailure(generateImages(ctx, SLUG, { beat: "1" }), ports);
		expect(error.code).toBe("not-found");
	});

	const changeBeat = (ctx: Context, index: number, fields: Partial<Beat>) =>
		Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(mapBeats(post, (b) => (b.index === index ? { ...b, ...fields } : b))),
			),
		);

	it.each([
		{ request: "as it was sent", change: async () => {}, fetchable: true },
		{
			request: "whose beat has another prompt since",
			change: (ctx: Context) => changeBeat(ctx, 0, { prompt: "a blue door" }),
			fetchable: false,
		},
		{
			request: "another beat carries on from",
			change: (ctx: Context) => changeBeat(ctx, 1, { continues: true }),
			fetchable: false,
		},
		{
			request: "a beat in another world carries on from",
			change: (ctx: Context) => changeBeat(ctx, 1, { continues: true, world: "dream" }),
			fetchable: true,
		},
		{ request: "of a try, with no image beside it", tried: true, fetchable: false },
		{ request: "of a try beside an image that fits", tried: true, hasImage: true, fetchable: true },
	])(
		"should call a paid request $request fetchable only if the run fetches it with the world gone ($fetchable)",
		async ({ change, tried, hasImage, fetchable }) => {
			// GIVEN beat 0's request paid for and not fetched, then its world's file deleted
			const { ctx, maker, ports } = await ready();
			if (hasImage) await generate(ctx, ports, { beat: "0" });
			await leaveRequestSaved(ctx, SLUG, maker, ports, {
				beat: "0",
				// A try with the seed of the beat's own image would be skipped, so it takes the next one.
				...(tried ? { try: true, reroll: hasImage === true } : {}),
			});
			await change?.(ctx);
			await approve(ctx);
			rmSync(worldFile(ctx, "daylight"));

			// WHEN its freshness is read, and the run is tried
			const { images } = await run(freshnessOf(ctx, await postOf(ctx)));
			const runSucceeds = await dryRun(ctx, ports, { beat: "0" }).then(
				() => true,
				() => false,
			);

			// THEN both say the same
			expect(images.find(({ beat }) => beat === 0)?.fetchable ?? false).toBe(fetchable);
			expect(runSucceeds).toBe(fetchable);
		},
	);

	it.each([
		{ pictures: [], action: "skip" },
		{ pictures: ["daylight"], action: "generate" },
		{ pictures: ["dream"], action: "generate" },
	])(
		"should plan $action for a picked image moved from daylight to dream when $pictures has pictures",
		async ({ pictures, action }) => {
			// GIVEN beat 0's image, made in daylight and picked by the user
			const ctx = testContext({ brand: { imagePrompt: { suffix: "film grain" } } });
			for (const world of pictures) seedWorldPictures(ctx, world, "cloud");
			const { ports } = await ready({ ctx });
			await generate(ctx, ports, { beat: "0", model: "fake-cast" });
			const image = (await postOf(ctx)).beats?.items[0]?.image;
			if (image !== undefined) await changeBeat(ctx, 0, { image: { ...image, picked: true } });

			// WHEN the beat moves to dream, and its images are planned
			await moveBeat(ctx, 0, "dream");
			await approve(ctx);
			const dry = await dryRun(ctx, ports, { beat: "0", model: "fake-cast" });
			const { images } = await run(freshnessOf(ctx, await postOf(ctx)), ports);

			// THEN it's kept only when neither world has pictures, as the next step's note says
			expect(dry.planned.map((plan) => plan.action)).toEqual([action]);
			expect(images.some(({ beat }) => beat === 0)).toBe(action === "generate");
		},
	);

	it("should take a world named like an object's own method", async () => {
		// GIVEN a post in a world called constructor
		const ctx = testContext({ brand: { imagePrompt: { suffix: "film grain" } } });
		seedWorld(ctx, "constructor", { style: "plain light" });
		const { ports } = await ready({ ctx, world: "constructor" });

		// WHEN its images are planned
		const dry = await dryRun(ctx, ports);

		// THEN both beats are planned in it, without a crash
		expect(dry.planned.map((p) => p.world)).toEqual(["constructor", "constructor"]);
	});
});
