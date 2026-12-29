// Continuity between beats: a continuing beat is sent the image of the beat before, a run makes a
// chain in beat order, its dry run counts and names the whole chain, and continuity steps aside
// where the image can't go, without failing the run.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import type { Beat } from "@shorts-studio/domain/post";
import { mapBeats } from "@shorts-studio/domain/post";
import { hashBytes } from "@shorts-studio/kernel";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { readLedger } from "../ledger.ts";
import { freshnessOf } from "../manifest/freshness.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakeImageMaker, fakePng, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages, type ImageFlags, leaveRequestSaved } from "../test/images.ts";
import { approveAsIs, approvedAsIs, seedPost } from "../test/posts.ts";
import { seedWorld } from "../test/worlds.ts";
import { beatSet } from "./beat.ts";
import { imageImport } from "./image-import.ts";

const SLUG = "2026-12-12-chain";
const MODE = { dryRun: false, confirmed: true } as const;

/** Three beats with prompts; beats 1 and 2 each carry on from the beat before. */
const CHAIN: ReadonlyArray<Beat> = [
	{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
	{ index: 1, start: 2, end: 4, text: "two", prompt: "the door opens", continues: true },
	{ index: 2, start: 4, end: 6, text: "three", prompt: "a hall behind it", continues: true },
];

/** The chain approved as it stands, made with a model that takes pictures unless told otherwise. */
const ready = async (beats: ReadonlyArray<Beat> = CHAIN, model = "fake-cast") => {
	const ctx = testContext({ config: { image: { model } } });
	await seedPost(
		ctx,
		SLUG,
		approvedAsIs({
			script: { file: "script.md", hash: "s" },
			beats: { inputHash: "b", items: beats },
		}),
	);
	const maker = fakeImageMaker();
	return { ctx, maker, ports: fakePorts({ imageMaker: maker }) };
};

const generate = (ctx: Context, ports: ReturnType<typeof fakePorts>, flags: ImageFlags = {}) =>
	run(generateImages(ctx, SLUG, flags), ports);

const dryRun = (ctx: Context, ports: ReturnType<typeof fakePorts>, flags: ImageFlags = {}) =>
	run(generateImages(ctx, SLUG, flags, true), ports);

/** Beat `index`'s current image. */
const imageOf = async (ctx: Context, index: number) => {
	const post = await Effect.runPromise(readPost(ctx, SLUG));
	const image = post.beats?.items.find((beat) => beat.index === index)?.image;
	if (image === undefined) throw new Error(`beat ${index} has no image`);
	return image;
};

/** The bytes of beat `index`'s current image, as the post's folder holds them. */
const imageBytes = async (ctx: Context, index: number): Promise<Uint8Array> => {
	const post = await Effect.runPromise(readPost(ctx, SLUG));
	const image = post.beats?.items.find((beat) => beat.index === index)?.image;
	if (image === undefined) throw new Error(`beat ${index} has no image`);
	return new Uint8Array(readFileSync(join(postDir(ctx, SLUG), image.file)));
};

const editBeats = (ctx: Context, change: (beat: Beat) => Beat) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) => Effect.succeed(mapBeats(post, change))),
	);

const setBeat = (
	ctx: Context,
	beat: number,
	settings: { readonly continues?: boolean; readonly prompt?: string; readonly world?: string },
) =>
	beatSet.run(
		{
			post: SLUG,
			beats: undefined,
			from: undefined,
			beat,
			prompt: settings.prompt,
			moment: undefined,
			motion: undefined,
			characters: undefined,
			world: settings.world,
			continues: settings.continues,
		},
		ctx,
		MODE,
	);

describe("continuity between beats", () => {
	it("should send each continuing beat the image the beat before has", async () => {
		// GIVEN a chain of three beats and a model that takes pictures
		const { ctx, maker, ports } = await ready();

		// WHEN every beat is made
		await generate(ctx, ports);

		// THEN they are sent in beat order, and each continuing beat carries the image before it
		expect(maker.submits).toHaveLength(3);
		expect(maker.submits[0]?.pictures).toEqual([]);
		expect(maker.submits[1]?.pictures).toEqual([await imageBytes(ctx, 0)]);
		expect(maker.submits[2]?.pictures).toEqual([await imageBytes(ctx, 1)]);
		expect(maker.submits[1]?.prompt).toContain("the moment just before this one");
	});

	it("should keep an imported image when the beat before it is made, until it is rerolled", async () => {
		// GIVEN beat 1, which carries on from beat 0, shows the user's own picture
		const { ctx, maker, ports } = await ready();
		const file = join(postDir(ctx, SLUG), "mine.png");
		writeFileSync(file, fakePng("mine"));
		await run(imageImport.run({ post: SLUG, beat: 1, file, from: undefined }, ctx, MODE));

		// WHEN beat 0 is made
		const result = await generate(ctx, ports, { beat: "0" });

		// THEN only beat 0 is paid for, and beat 1 keeps the picture
		expect(result.planned.map((item) => item.beat)).toEqual([0]);
		expect(maker.submits).toHaveLength(1);
		expect((await imageOf(ctx, 1)).source).toBe("imported");
		// AND rerolling both makes beat 1 from beat 0's new image
		const both = await dryRun(ctx, ports, { beat: "0,1", reroll: true });
		expect(both.planned.map((item) => [item.beat, item.follows])).toContainEqual([1, 0]);
	});

	it("should not pay for the beat before an imported image unless that image is made again", async () => {
		// GIVEN beat 1 shows the user's picture, and beat 0's image no longer fits its prompt
		const { ctx, ports } = await ready();
		await generate(ctx, ports, { beat: "0" });
		const file = join(postDir(ctx, SLUG), "mine.png");
		writeFileSync(file, fakePng("mine"));
		await run(imageImport.run({ post: SLUG, beat: 1, file, from: undefined }, ctx, MODE));
		await editBeats(ctx, (beat) => (beat.index === 0 ? { ...beat, prompt: "a green door" } : beat));
		await approveAsIs(ctx, SLUG);

		// WHEN beat 1 is named, then named to be made again
		const kept = await dryRun(ctx, ports, { beat: "1" });
		const rerolled = await dryRun(ctx, ports, { beat: "1", reroll: true });

		// THEN beat 0 is made first only for the reroll, which sends its image
		expect(kept.planned.map((item) => [item.beat, item.action])).toEqual([[1, "skip"]]);
		expect(rerolled.planned.slice(0, 2).map((item) => [item.beat, item.neededBy])).toEqual([
			[0, 1],
			[1, undefined],
		]);
	});

	it("should make the beats that continue from a rerolled beat, in order, after it", async () => {
		// GIVEN a chain whose images are all made
		const { ctx, maker, ports } = await ready();
		await generate(ctx, ports);
		const before = maker.submits.length;

		// WHEN only the first beat is rerolled
		const result = await generate(ctx, ports, { beat: "0", reroll: true });

		// THEN beats 0, 1 and 2 are planned, beat 1 is sent beat 0's new image after it, and beat 2
		// is planned again once beat 1 is saved: the fake draws beat 1 the same from the same prompt
		// and seed, so beat 2 still fits and nothing is paid for it
		expect(result.planned.map((item) => [item.beat, item.follows])).toEqual([
			[0, undefined],
			[1, 0],
			[2, 1],
		]);
		expect(maker.submits.slice(before).map((sent) => sent.prompt.split(".")[0])).toEqual([
			"a red door",
			"the door opens",
		]);
		expect(maker.submits[before + 1]?.pictures).toEqual([await imageBytes(ctx, 0)]);
	});

	it("should count and name the whole chain on a dry run of the first beat", async () => {
		// GIVEN a chain whose images are all made
		const { ctx, ports } = await ready();
		await generate(ctx, ports);

		// WHEN the first beat's reroll is only estimated
		const estimate = await dryRun(ctx, ports, { beat: "0", reroll: true });

		// THEN it counts three images, the followers priced with the picture they'll be sent
		expect(estimate.planned.filter((item) => item.action === "generate")).toHaveLength(3);
		expect(estimate.planned.find((item) => item.beat === 2)?.pictures).toBe(1);
		expect(estimate.estimateUsd).toBeCloseTo(0.02 + 2 * (0.02 + 0.005));
	});

	it("should skip the beats after one the provider refused, reserving nothing for them", async () => {
		// GIVEN a chain, and a provider that refuses the first request
		const { ctx, maker, ports } = await ready();
		maker.refuse.add(1);

		// WHEN every beat is made
		const error = await runFailure(generateImages(ctx, SLUG), ports);

		// THEN beats 1 and 2 are named as skipped, and only beat 0 was ever reserved for
		expect(error.message).toContain("Beats 1, 2 continue from it");
		const reserved = (await Effect.runPromise(readLedger(ctx))).filter(
			(entry) => entry.type === "reserve",
		);
		expect(reserved.map((entry) => ("note" in entry ? entry.note : ""))).toEqual(["beat 0"]);
		expect(maker.submits).toHaveLength(1);
	});

	it("should not send a prompt changed while the beat before it is made", async () => {
		// GIVEN a run that waits for beat 0's request to be taken
		const { ctx, maker, ports } = await ready();
		maker.answer = "held";
		const running = runFailure(generateImages(ctx, SLUG), ports);
		await vi.waitUntil(() => maker.held === 1);

		// WHEN beat 1 gets a prompt the user hasn't approved, and beat 0 is then made
		await run(setBeat(ctx, 1, { prompt: "a prompt nobody approved" }));
		maker.answer = "image";
		maker.letGo();
		const error = await running;

		// THEN the run stops for the approval, with nothing sent or reserved after beat 0
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("nothing will be spent on beat 1");
		expect(maker.submits.map((sent) => sent.prompt.split(".")[0])).toEqual(["a red door"]);
		const reserved = (await Effect.runPromise(readLedger(ctx))).filter(
			(entry) => entry.type === "reserve",
		);
		expect(reserved).toHaveLength(1);
		// AND beat 0's image, paid for, is kept
		expect((await imageOf(ctx, 0)).source).toBe("generated");
	});

	it("should make an out-of-date earlier beat first when a later one needs it", async () => {
		// GIVEN a made chain whose beat 1 got a new prompt, approved by the user
		const { ctx, ports } = await ready();
		await generate(ctx, ports);
		await editBeats(ctx, (beat) =>
			beat.index === 1 ? { ...beat, prompt: "the door creaks" } : beat,
		);
		await approveAsIs(ctx, SLUG);

		// WHEN only beat 2 is estimated
		const estimate = await dryRun(ctx, ports, { beat: "2" });

		// THEN beat 1 is counted first, as needed by beat 2, then beat 2 after it
		expect(
			estimate.planned
				.filter((item) => item.action === "generate")
				.map((item) => [item.beat, item.neededBy, item.follows]),
		).toEqual([
			[1, 2, undefined],
			[2, undefined, 1],
		]);
	});

	it("should not make an out-of-date earlier beat whose image wouldn't be sent", async () => {
		// GIVEN a made chain whose beat 1 now shows the user's clip and has a new prompt
		const { ctx, ports } = await ready();
		await generate(ctx, ports);
		await editBeats(ctx, (beat) =>
			beat.index === 1 ? { ...beat, prompt: "the door creaks", clip: beatClip() } : beat,
		);
		await approveAsIs(ctx, SLUG);

		// WHEN only beat 2 is estimated
		const estimate = await dryRun(ctx, ports, { beat: "2" });

		// THEN beat 1, under the clip, isn't paid for
		expect(estimate.planned.map((item) => item.beat)).toEqual([2]);
	});

	it("should put a continuing beat out of date when the image before it changes", async () => {
		// GIVEN a made chain
		const { ctx, ports } = await ready();
		await generate(ctx, ports);

		// WHEN beat 0 is rerolled on its own, without its followers being made yet
		await editBeats(ctx, (beat) => (beat.index === 0 ? { ...beat, seed: 99 } : beat));
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		const fresh = await run(freshnessOf(ctx, post), ports);

		// THEN beat 0 is out of date, and beat 1 stays current until beat 0 is made again
		expect(fresh.images.map((image) => image.beat)).toEqual([0]);
	});

	it("should make a continuing beat without the image before it on a model that takes no pictures", async () => {
		// GIVEN a chain made with a model that takes no reference pictures
		const { ctx, maker, ports } = await ready(CHAIN, "fake-fast");

		// WHEN every beat is made
		const result = await generate(ctx, ports);

		// THEN nothing carries a picture, the result says why, and the images stay current
		expect(maker.submits.map((sent) => sent.pictures.length)).toEqual([0, 0, 0]);
		expect(result.planned.find((item) => item.beat === 1)?.continuity).toBe(
			"not sent: the model takes no reference pictures",
		);
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.beats?.items[1]?.image?.continuity).toBe("model");
		expect((await run(freshnessOf(ctx, post), ports)).images).toEqual([]);
		expect((await dryRun(ctx, ports)).estimateUsd).toBe(0);
	});

	it("should not send an imported image to the beat after it", async () => {
		// GIVEN a chain whose first beat shows an image the user imported
		const { ctx, maker, ports } = await ready();
		await run(
			imageImport.run(
				{ post: SLUG, beat: 0, file: await writtenPng(ctx), from: undefined },
				ctx,
				MODE,
			),
			ports,
		);
		await approveAsIs(ctx, SLUG);

		// WHEN the beats are made
		const result = await generate(ctx, ports);

		// THEN beat 1 is made without it, and the result says how to send it instead
		expect(maker.submits[0]?.pictures).toEqual([]);
		expect(result.planned.find((item) => item.beat === 1)?.continuity).toContain(
			"add it to the world or a character",
		);
	});

	it("should stop continuity where the world changes", async () => {
		// GIVEN a chain whose middle beat is in another world
		const { ctx, maker, ports } = await ready();
		seedWorld(ctx, "dream", { style: "pastel haze" });
		await editBeats(ctx, (beat) => (beat.index === 1 ? { ...beat, world: "dream" } : beat));
		await approveAsIs(ctx, SLUG);

		// WHEN every beat is made
		await generate(ctx, ports);

		// THEN neither beat 1 nor beat 2, back in no world, is sent the image before it
		expect(maker.submits.map((sent) => sent.pictures.length)).toEqual([0, 0, 0]);
	});
});

describe("an interrupted chain", () => {
	it("should resume a continuing beat's saved request while the image before it is the same", async () => {
		// GIVEN a made chain whose beat 1 reroll was cut short after it was paid for
		const { ctx, maker, ports } = await ready();
		await generate(ctx, ports);
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "1", reroll: true });
		const sent = maker.submits.length;

		// WHEN the images are made again
		await generate(ctx, ports);

		// THEN beat 1's request is fetched, not sent again, and only beat 2 after it is sent
		expect(maker.submits.length - sent).toBe(1);
		expect(maker.submits.at(-1)?.prompt.split(".")[0]).toBe("a hall behind it");
	});

	it("should keep a saved request as an attempt and make the beat again once the image before it changed", async () => {
		// GIVEN a made chain whose beat 1 reroll was cut short, then beat 0 shows another image
		const { ctx, maker, ports } = await ready();
		await generate(ctx, ports);
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "1", reroll: true });
		const another = new TextEncoder().encode("another picture");
		writeFileSync(join(postDir(ctx, SLUG), (await imageOf(ctx, 0)).file), another);
		await editBeats(ctx, (beat) =>
			beat.index === 0 && beat.image !== undefined
				? { ...beat, image: { ...beat.image, hash: hashBytes(another) } }
				: beat,
		);
		const sent = maker.submits.length;

		// WHEN the images are made again
		await generate(ctx, ports);

		// THEN beat 1 is made again from the new image, its paid request kept as an attempt beside it
		expect(maker.submits.length - sent).toBe(2);
		expect(maker.submits[sent]?.pictures).toEqual([another]);
		const history = attemptsOf(await run(readHistory(ctx, SLUG), ports));
		expect(history.filter((attempt) => attempt.beat === 1)).toHaveLength(3);
	});
});

describe("beat set --continues", () => {
	it("should refuse continuity on the first beat, saving nothing", async () => {
		// GIVEN a chain
		const { ctx } = await ready();

		// WHEN beat 0 is set to continue
		const error = await runFailure(setBeat(ctx, 0, { continues: true }));

		// THEN it fails with usage
		expect(error.code).toBe("usage");
	});

	it("should ask for approval again when a beat starts or stops continuing", async () => {
		// GIVEN an approved chain
		const { ctx } = await ready();

		// WHEN beat 2 stops continuing
		const result = await run(setBeat(ctx, 2, { continues: false }));

		// THEN the script waits for the user, naming the change, and the beat no longer says it continues
		expect(result.next).toContain("whether beat 2 continues");
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.beats?.items[2]?.continues).toBeUndefined();
	});

	it("should keep an approval made before continuity existed", async () => {
		// GIVEN beats without continuity, approved before approvals recorded it
		const { ctx } = await ready(CHAIN.map(({ continues: _, ...beat }) => beat));
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN the approval has no continuity list and still holds
		expect(post.script?.approvedContinues).toBeUndefined();
		expect((await run(setBeat(ctx, 1, { world: "" }))).next).not.toContain("approve");
	});
});

/** A small PNG in the post's own folder, for `image import`. */
const writtenPng = async (ctx: Context): Promise<string> => {
	const { writeFileSync } = await import("node:fs");
	const file = join(postDir(ctx, SLUG), "photo.png");
	writeFileSync(file, fakePng("a photo"));
	return file;
};
