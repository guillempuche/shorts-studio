// `image generate` for beats that name characters: the approved reference pictures go with the
// request, to a model that takes them, and nothing is spent when they can't.

import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashOf } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	characterFolder,
	freshnessOf,
	mapBeats,
	pictureFileName,
	postDir,
	readPost,
	stageOf,
	updatePost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import { readLedger } from "../ledger.ts";
import { fakeJpeg, seedCharacter } from "../test/characters.ts";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages, type ImageFlags } from "../test/images.ts";
import { seedUpToDate, seedWithScript } from "../test/posts.ts";
import { macThatSays } from "../test/signed.ts";
import { pageThenTerminal } from "../test/steps.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { attemptPick } from "./attempt.ts";
import { characterAdd } from "./character.ts";
import { postShow } from "./post-show.ts";
import { scriptApprove } from "./script.ts";

const SLUG = "2026-12-06-maria";
const MODE = { dryRun: false, confirmed: true } as const;

const SCRIPT = "The story.\n";

/** Two beats with prompts, beat 1 showing maria, and a script waiting for the user's approval. */
const castPost = () => ({
	script: { file: "script.md", hash: hashOf(SCRIPT) },
	beats: {
		inputHash: "b",
		items: [
			{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
			{
				index: 1,
				start: 2,
				end: 4,
				text: "two",
				prompt: "the woman in image 1 at the door",
				characters: ["maria"],
			},
		],
	},
});

/** maria with two pictures, the post above approved by the user, and an image provider. */
const approvedWithMaria = async (maker: FakeImageMaker = fakeImageMaker()) => {
	const ctx = testContext();
	const hashes = seedCharacter(ctx, "maria", "front", "side");
	await seedWithScript(ctx, SLUG, castPost());
	const ports = fakePorts({ imageMaker: maker });
	await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
	return { ctx, maker, ports, hashes };
};

/** Speech and its transcript, so the post's next step after approval is its images. */
const SPEECH = {
	file: "audio/audio.m4a",
	hash: "a",
	origin: "mine",
	kind: "speech",
	durationSec: 4,
	source: "recording.m4a",
} as const;
const TRANSCRIPT = {
	file: "transcript.json",
	hash: "t",
	inputHash: "ti",
	provider: "fake-transcriber",
	model: "fake",
	language: "en",
};

const generate = (ctx: Context, flags: ImageFlags = {}, dryRun = false) =>
	generateImages(ctx, SLUG, flags, dryRun);

const ledgerOf = (ctx: Context) => Effect.runPromise(readLedger(ctx));
const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

describe("image generate with characters", () => {
	it("should refuse a model that takes no reference pictures before reserving, naming the beat and the models that do", async () => {
		// GIVEN an approved post whose beat 1 shows maria
		const { ctx, maker, ports } = await approvedWithMaria();

		// WHEN images are made with fake-fast, which takes no pictures
		const error = await runFailure(generate(ctx, { model: "fake-fast" }), ports);

		// THEN it fails with usage, naming beat 1 and fake-cast, before anything is sent or reserved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("Beat 1");
		expect(error.fix).toContain("fake-cast");
		expect(maker.submits).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
	});

	it("should refuse the same way on a dry run", async () => {
		// GIVEN an approved post whose beat 1 shows maria
		const { ctx, ports } = await approvedWithMaria();

		// WHEN a dry run plans images with fake-fast
		const error = await runFailure(generate(ctx, { model: "fake-fast" }, true), ports);

		// THEN it fails with usage too, so the estimate never hides it
		expect(error.code).toBe("usage");
	});

	it("should send the approved pictures to the model's reference endpoint, and price them", async () => {
		// GIVEN an approved post whose beat 1 shows maria, who has two pictures
		const { ctx, maker, ports } = await approvedWithMaria();

		// WHEN a dry run, then the real run, make the images with fake-cast
		const planned = await run(generate(ctx, { model: "fake-cast" }, true), ports);
		await run(generate(ctx, { model: "fake-cast" }), ports);

		// THEN beat 1 is estimated at the image plus two pictures, and beat 0 at the image alone
		expect(planned.planned.map((p) => [p.beat, p.estimateUsd, p.pictures])).toEqual([
			[0, 0.02, undefined],
			[1, 0.03, 2],
		]);
		// AND beat 1's request carried maria's two pictures, byte for byte, to the edit endpoint
		const sent = maker.submits.find((s) => s.prompt.startsWith("the woman"));
		expect(sent?.endpoint).toBe("fake/cast/edit");
		expect(sent?.pictures.map((p) => new TextDecoder().decode(p.slice(4))).sort()).toEqual([
			"front",
			"side",
		]);
		// AND the reservation matched the estimate, with the pictures on its ledger line
		const reserved = (await ledgerOf(ctx)).filter((e) => e.type === "reserve" && e.pictures === 2);
		expect(reserved).toHaveLength(1);
		expect(reserved[0]?.usd).toBeCloseTo(0.03);
		expect(reserved[0]?.usdPerPicture).toBe(0.005);
	});

	it("should give each picture its role in the prompt, with the character's traits", async () => {
		// GIVEN maria with two pictures and traits, in a post set in dusk, which has one picture,
		// approved by the user
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front", "side");
		await run(
			characterAdd.run(
				{ name: "maria", file: undefined, traits: "woman in her 60s, grey hair" },
				ctx,
				MODE,
			),
		);
		seedWorld(ctx, "dusk", { style: "warm low sun" });
		seedWorldPictures(ctx, "dusk", "sky");
		await seedWithScript(ctx, SLUG, { ...castPost(), world: "dusk" });
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN the images are made with fake-cast
		await run(generate(ctx, { model: "fake-cast" }), ports);

		// THEN beat 1's prompt numbers maria's pictures with her traits, then dusk's as the look only
		const sent = maker.submits.find((s) => s.prompt.startsWith("the woman"));
		expect(sent?.pictures).toHaveLength(3);
		expect(sent?.prompt).toBe(
			"the woman in image 1 at the door. Images 1–2 show maria (woman in her 60s, grey hair): keep how they look, do not redesign them. Image 3 sets the look only: take the light, colour and texture, not what it shows. Style: warm low sun.",
		);
		// AND beat 0, with dusk's picture alone, says only that
		expect(maker.submits.find((s) => s.prompt.startsWith("a red door"))?.prompt).toBe(
			"a red door. Image 1 sets the look only: take the light, colour and texture, not what it shows. Style: warm low sun.",
		);
	});

	it("should record the pictures on the image, so the next run finds it up to date", async () => {
		// GIVEN beat 1's image made with maria's pictures
		const { ctx, maker, ports, hashes } = await approvedWithMaria();
		await run(generate(ctx, { model: "fake-cast" }), ports);

		// WHEN images are made again
		const again = await run(generate(ctx, { model: "fake-cast" }), ports);

		// THEN beat 1's image records her pictures, and nothing is sent again
		const beat = (await postOf(ctx)).beats?.items[1];
		expect(beat?.image?.references?.map((r) => r.hash)).toEqual([...hashes].sort());
		expect(again.planned.every((p) => p.action === "skip")).toBe(true);
		expect(maker.submits).toHaveLength(2);
		const fresh = await run(freshnessOf(ctx, await postOf(ctx)));
		expect(fresh.images).toEqual([]);
	});

	it("should keep sending the approved pictures when one is added afterwards, and say so in post show", async () => {
		// GIVEN an approved post whose beat 1 shows maria, and a third picture added afterwards
		const { ctx, maker, ports } = await approvedWithMaria();
		seedCharacter(ctx, "maria", "smiling");

		// WHEN the post is shown, then its images are made
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);
		await run(generate(ctx, { model: "fake-cast" }), ports);

		// THEN the post is still approved, and post show says one new picture goes once approved again
		expect(stageOf(await postOf(ctx))).toBe("assets");
		expect(shown.characters).toEqual([
			expect.objectContaining({ name: "maria", beats: [1], added: 1, gone: 0 }),
		]);
		expect(shown.characters?.[0]?.pictures).toHaveLength(2);
		// AND only the two approved pictures were sent
		const sent = maker.submits.find((s) => s.prompt.startsWith("the woman"));
		expect(sent?.pictures).toHaveLength(2);
	});

	it("should refuse before reserving when an approved picture was changed by hand", async () => {
		// GIVEN an approved post, and one of maria's approved pictures overwritten under its name
		const { ctx, maker, ports, hashes } = await approvedWithMaria();
		const file = join(characterFolder(ctx, "maria"), pictureFileName(hashes[0] as string));
		writeFileSync(file, fakeJpeg("someone else"));

		// WHEN images are made
		const error = await runFailure(generate(ctx, { model: "fake-cast" }), ports);

		// THEN it waits for the user's approval, naming the file, and nothing was sent or reserved
		expect(error.code).toBe("needs-approval");
		// AND a Mac's agent sends them to the review page for it
		const onMac = { ...ctx, ownerPrompt: macThatSays({ answer: "yes" }).ownerPrompt };
		const there = await runFailure(generate(onMac, { model: "fake-cast" }), ports);
		expect(there.nextSteps).toEqual(pageThenTerminal(SLUG));
		expect(error.message).toContain(file);
		expect(maker.submits).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
	});

	it("should fetch a request paid for, rather than refuse, when the model in use takes no pictures", async () => {
		// GIVEN beat 1's request sent with fake-cast and maria's pictures, and not fetched yet
		const maker = fakeImageMaker();
		const { ctx, ports } = await approvedWithMaria(maker);
		maker.answer = "never";
		await run(
			generate(ctx, { model: "fake-cast", beat: "1" }).pipe(
				Effect.timeout("50 millis"),
				Effect.ignore,
			),
			ports,
		);
		maker.answer = "image";

		// WHEN images are made for beat 1 with fake-fast, which takes no pictures
		const result = await run(generate(ctx, { model: "fake-fast", beat: "1" }), ports);

		// THEN the image paid for becomes beat 1's, made with fake-cast, and nothing new is sent
		expect(result.planned).toEqual([
			expect.objectContaining({ beat: 1, action: "resume", model: "fake-cast" }),
		]);
		const image = (await postOf(ctx)).beats?.items[1]?.image;
		expect(image?.model).toBe("fake-cast");
		expect(image?.references).toHaveLength(2);
		expect(maker.submits).toHaveLength(1);
	});
});

describe("a saved request once the approved pictures change", () => {
	it("should say its fetch also pays for a new image, not that it costs nothing", async () => {
		// GIVEN beat 1's request sent with maria's two pictures and not fetched, then a third
		// picture added and the post approved again
		const maker = fakeImageMaker();
		const { ctx, ports } = await approvedWithMaria(maker);
		maker.answer = "never";
		await run(
			generate(ctx, { model: "fake-cast", beat: "1" }).pipe(
				Effect.timeout("50 millis"),
				Effect.ignore,
			),
			ports,
		);
		seedCharacter(ctx, "maria", "smiling");
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN beat 1 is rerolled, which refuses while its request waits
		const error = await runFailure(
			generate(ctx, { model: "fake-cast", beat: "1", reroll: true }),
			ports,
		);

		// THEN the fetch it names says it also pays for a new image for beat 1
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("pays for a new one for beat 1");
	});
});

describe("attempt pick with characters", () => {
	it("should refuse an attempt made from other pictures than the beat sends now", async () => {
		// GIVEN beat 1's image made with maria, then maria taken off beat 1, approved, and made again
		const { ctx, ports } = await approvedWithMaria();
		await run(generate(ctx, { model: "fake-cast" }), ports);
		const withMaria = (await postOf(ctx)).beats?.items[1]?.image?.attempt as string;
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(mapBeats(post, (b) => (b.index === 1 ? Struct.omit(b, ["characters"]) : b))),
			),
		);
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);
		await run(generate(ctx, { model: "fake-cast" }), ports);

		// WHEN the user picks the image made with maria
		const error = await runFailure(attemptPick.run({ post: SLUG, attempt: withMaria }, ctx, MODE));

		// THEN it's refused as made from other pictures
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("other reference pictures");
	});
});

describe("image generate with more pictures than the model takes", () => {
	it("should refuse before reserving, naming the beat and the most the model takes", async () => {
		// GIVEN maria with four approved pictures, and fake-cast, which takes at most 3
		const ctx = testContext();
		seedCharacter(ctx, "maria", "a", "b", "c", "d");
		await seedWithScript(ctx, SLUG, castPost());
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN images are made with fake-cast
		const error = await runFailure(generate(ctx, { model: "fake-cast" }), ports);

		// THEN it fails with usage, naming beat 1 and the limit, and nothing was sent or reserved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("Beat 1 sends 4 reference pictures");
		expect(error.message).toContain("at most 3");
		expect(maker.submits).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
	});
});

describe("post show with characters", () => {
	it("should say, with its next step, that beats with characters need a model that takes pictures", async () => {
		// GIVEN a transcribed post whose beat 1 shows maria, approved, with no images yet
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front");
		await seedUpToDate(ctx, SLUG, { ...castPost(), audio: SPEECH, transcript: TRANSCRIPT });
		writeFileSync(join(postDir(ctx, SLUG), "script.md"), SCRIPT);
		const ports = fakePorts();
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN its image step says beat 1 shows characters and needs such a model
		const step = shown.nextSteps[0];
		expect(step).toMatchObject({ by: "agent", tool: "image_generate" });
		expect(step?.note).toContain("beat 1 show characters");
		expect(step?.note).toContain("models list");
	});
});

describe("script approve with characters", () => {
	it("should record each named character's pictures, and need approving again when a beat's characters change", async () => {
		// GIVEN maria with two pictures and a post whose beat 1 shows her
		const { ctx, hashes } = await approvedWithMaria();

		const approved = await postOf(ctx);

		// WHEN beat 0 is given maria too, after the approval
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (b) => (b.index === 0 ? { ...b, characters: ["maria"] } : b)),
				),
			),
		);

		// THEN the approval had recorded maria's pictures and each beat's characters
		expect(approved.script?.approvedPictures).toEqual({ maria: [...hashes].sort() });
		expect(approved.script?.approvedCharacters).toEqual([[], ["maria"]]);
		// THEN the post is no longer approved, naming beat 0's characters
		const error = await runFailure(generate(ctx, { model: "fake-cast" }));
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("the characters of beat 0");
	});

	it("should refuse to approve a post whose beats name a character with no pictures", async () => {
		// GIVEN a post whose beat 1 shows maria, whose pictures were all deleted
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front");
		await seedWithScript(ctx, SLUG, castPost());
		rmSync(characterFolder(ctx, "maria"), { recursive: true });

		// WHEN the user approves it
		const error = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN it fails with usage, naming maria, and the post stays unapproved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("maria");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});
});
