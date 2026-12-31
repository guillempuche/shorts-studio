// What images, a voice-over and music do on a post whose script the user hasn't approved: a real
// run refuses, and a dry run gives the price without sending, reserving or writing anything.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NextStep, ShortsError } from "@shorts-studio/kernel";
import type { Context, LibraryVoice, RunMode } from "@shorts-studio/manifest";
import { type Beat, mapBeats, type Post, postDir, updatePost } from "@shorts-studio/manifest";
import { BROKEN_CONFIG, testContext } from "@shorts-studio/manifest/test";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import type { Ports } from "../app-ports.ts";
import { type Budget, ledgerFile } from "../ledger.ts";
import { fakeMusicMaker, fakeVoiceMaker } from "../test/audio-makers.ts";
import { seedCharacter } from "../test/characters.ts";
import { fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages, leaveRequestSaved } from "../test/images.ts";
import {
	handEdit,
	type PostFields,
	readyForImages,
	seedPost,
	seedUpToDate,
} from "../test/posts.ts";
import { macThatSays } from "../test/signed.ts";
import { pageThenTerminal } from "../test/steps.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { audioMusic } from "./audio-music.ts";
import { audioVoice } from "./audio-voice.ts";
import { imageGenerate } from "./image.ts";
import { scriptApprove, scriptSet } from "./script.ts";

const SLUG = "2026-12-29-price";
const YES: RunMode = { dryRun: false, confirmed: true };
/** A run without `--yes` whose dry run estimated $0, as `afterDryRun` starts it. */
const NO_YES: RunMode = { dryRun: false, confirmed: false };

const NARRATOR: LibraryVoice = { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] };

const withNarrator = (more: Parameters<typeof testContext>[0] = {}) =>
	testContext({ ...more, brand: { voices: { narrator: NARRATOR } } });

/** Fake providers of the three paid steps, and how many paid calls reached them. */
const makers = () => {
	const image = fakeImageMaker();
	const voice = fakeVoiceMaker();
	const music = fakeMusicMaker();
	return {
		image,
		ports: fakePorts({ imageMaker: image, voiceMaker: voice, musicMaker: music }),
		calls: () => image.submits.length + image.results + voice.spoken.length + music.composed.length,
	};
};

const images = (ctx: Context, mode: RunMode) =>
	imageGenerate.run(
		{
			post: SLUG,
			beat: undefined,
			reroll: false,
			model: undefined,
			try: false,
			world: undefined,
			experiment: undefined,
		},
		ctx,
		mode,
	);

const saveScript = (ctx: Context, text: string) =>
	run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, YES));

/** Takes the user's approval off the post, as a script that was never approved. */
const withdrawApproval = (ctx: Context) =>
	handEdit(ctx, SLUG, (json) => {
		const { approvedHash: _, ...script } = json["script"] as Record<string, unknown>;
		return { ...json, script };
	});

interface PaidStep {
	readonly step: string;
	/** Creates a post ready for the step, its script approved. */
	readonly seed: (ctx: Context) => Promise<void>;
	readonly start: (
		ctx: Context,
		mode: RunMode,
	) => Effect.Effect<
		{
			readonly estimateUsd: number;
			readonly budget?: Budget | undefined;
			readonly waitsFor?: { readonly what: string; readonly why: string } | undefined;
			readonly nextSteps: ReadonlyArray<NextStep>;
		},
		ShortsError,
		Ports
	>;
}

const PAID_STEPS: readonly [PaidStep, PaidStep, PaidStep] = [
	{
		step: "image generate",
		seed: async (ctx: Context) => {
			await seedPost(ctx, SLUG, readyForImages());
		},
		start: images,
	},
	{
		step: "audio voice",
		seed: async (ctx: Context) => {
			await seedPost(ctx, SLUG);
			await saveScript(ctx, "voice: narrator\nHello there.");
			await run(scriptApprove.run({ post: SLUG }, ctx, YES));
		},
		start: (ctx: Context, mode: RunMode) => audioVoice.run({ post: SLUG }, ctx, mode),
	},
	{
		step: "audio music",
		seed: async (ctx: Context) => {
			await seedPost(ctx, SLUG);
			await saveScript(ctx, "music: slow warm piano\nA story told in pictures.");
			await run(scriptApprove.run({ post: SLUG }, ctx, YES));
		},
		start: (ctx: Context, mode: RunMode) =>
			audioMusic.run({ post: SLUG, under: false, seconds: 30, model: undefined }, ctx, mode),
	},
];

/** The post's record and history and the ledger, byte for byte; undefined for a file not there. */
const filesOf = (ctx: Context) =>
	[
		join(postDir(ctx, SLUG), "post.json"),
		join(postDir(ctx, SLUG), "history.jsonl"),
		ledgerFile(ctx),
	].map((file) => (existsSync(file) ? readFileSync(file, "utf8") : undefined));

const APPROVAL_STEP = { by: "user", cli: `shorts-studio script approve --post ${SLUG}` };

describe("a paid run before the user's approval", () => {
	it.each(
		PAID_STEPS.flatMap((paid) => [
			{ ...paid, asked: "with yes", mode: YES },
			{ ...paid, asked: "without yes", mode: NO_YES },
		]),
	)(
		"should refuse $step $asked, with the approval as its one step",
		async ({ seed, start, mode }) => {
			// GIVEN a post ready for it, except that the user hasn't approved its script
			const ctx = withNarrator();
			await seed(ctx);
			withdrawApproval(ctx);
			const { ports, calls } = makers();
			const before = filesOf(ctx);

			// WHEN it runs for real
			const error = await runFailure(start(ctx, mode), ports);

			// THEN it waits for the user's approval, and its only step is theirs
			expect(error.code).toBe("needs-approval");
			expect(error.nextSteps).toEqual([expect.objectContaining(APPROVAL_STEP)]);
			expect(error.nextSteps[0]?.tool).toBeUndefined();
			// AND nothing was sent, reserved or written
			expect(calls()).toBe(0);
			expect(filesOf(ctx)).toEqual(before);
		},
	);

	it.each(PAID_STEPS)(
		"should refuse $step when the approval goes after the run began, before its lock",
		async ({ seed, start }) => {
			// GIVEN an approved post, whose approval is taken off as the run asks for the post's lock:
			// after its first read, before the read it pays from
			const base = withNarrator();
			await seed(base);
			let withdrawn = false;
			const ctx: Context = {
				...base,
				machineId: () => {
					if (!withdrawn) withdrawApproval(base);
					withdrawn = true;
					return base.machineId();
				},
			};
			const { ports, calls } = makers();

			// WHEN it runs with yes
			const error = await runFailure(start(ctx, YES), ports);

			// THEN it's refused on what the post says now, and nothing was sent or reserved
			expect(withdrawn).toBe(true);
			expect(error.code).toBe("needs-approval");
			expect(calls()).toBe(0);
			expect(existsSync(ledgerFile(ctx))).toBe(false);
		},
	);

	it.each([
		["with yes", YES],
		["without yes", NO_YES],
	])("should leave an image already paid for where it is, %s", async (_, mode) => {
		// GIVEN beat 0's request paid for and not fetched, then the approval taken off
		const ctx = withNarrator();
		await seedPost(ctx, SLUG, readyForImages());
		const { image, ports, calls } = makers();
		await leaveRequestSaved(ctx, SLUG, image, ports, { beat: "0" });
		withdrawApproval(ctx);
		const before = filesOf(ctx);
		const callsBefore = calls();

		// WHEN images are generated for real
		const error = await runFailure(images(ctx, mode), ports);

		// THEN it's refused, nothing is fetched or sent, and nothing changes
		expect(error.code).toBe("needs-approval");
		expect(calls()).toBe(callsBefore);
		expect(filesOf(ctx)).toEqual(before);
	});
});

/** A dry run the user or agent asked for, as the CLI and MCP mark it. */
const ASKED: RunMode = { dryRun: true, confirmed: false, beforeApproval: true };
/** A dry run standing in for a missing `--yes`: nobody asked for it. */
const STAND_IN: RunMode = { dryRun: true, confirmed: false };

describe("a dry run before the user's approval", () => {
	it.each([
		{ ...PAID_STEPS[0], usd: 0.02 },
		// "Hello there." at $0.0001 a character.
		{ ...PAID_STEPS[1], usd: 0.0012 },
		{ ...PAID_STEPS[2], usd: 0.1 },
	])("should price $step as after the approval, and lead to it", async ({ seed, start, usd }) => {
		// GIVEN the same post with and without the user's approval
		const ctx = withNarrator();
		await seed(ctx);
		const { ports, calls } = makers();
		const after = await run(start(ctx, ASKED), ports);
		withdrawApproval(ctx);
		const files = filesOf(ctx);

		// WHEN a dry run is asked for before the approval
		const before = await run(start(ctx, ASKED), ports);

		// THEN it gives the price the approved post has
		expect(before.estimateUsd).toBeCloseTo(usd);
		expect(before.estimateUsd).toBe(after.estimateUsd);
		expect(before.budget?.fits).toBe(true);
		// AND it says the real run waits for the user, whose step comes first, never the paid run
		expect(before.waitsFor).toMatchObject({ what: "approval" });
		expect(after.waitsFor).toBeUndefined();
		expect(before.nextSteps[0]).toMatchObject(APPROVAL_STEP);
		expect(before.nextSteps.some((step) => step.args?.["yes"] === true)).toBe(false);
		// AND nothing was sent, reserved or written
		expect(calls()).toBe(0);
		expect(filesOf(ctx)).toEqual(files);
	});

	it.each(PAID_STEPS)(
		"should refuse $step when nobody asked for the dry run",
		async ({ seed, start }) => {
			// GIVEN an unapproved post
			const ctx = withNarrator();
			await seed(ctx);
			withdrawApproval(ctx);

			// WHEN the dry run only stands in for a missing --yes
			const error = await runFailure(start(ctx, STAND_IN), makers().ports);

			// THEN it's refused as the real run is
			expect(error.code).toBe("needs-approval");
		},
	);
});

/** Beats 0 and up, each with these fields. */
const beatsOf = (...fields: ReadonlyArray<Partial<Beat>>): NonNullable<Post["beats"]> => ({
	inputHash: "b",
	items: fields.map((field, index) => ({
		index,
		start: index * 2,
		end: index * 2 + 2,
		text: `line ${index}`,
		prompt: `picture ${index}`,
		...field,
	})),
});

/** A post with this script and beats that the user never approved. */
const unapproved = (ctx: Context, beats: Post["beats"], more: PostFields = {}) =>
	seedPost(ctx, SLUG, {
		script: { file: "script.md", hash: "s" },
		...(beats === undefined ? {} : { beats }),
		...more,
	});

/** The user's own music, so a post with beats has nothing left to do before its prompts. */
const MUSIC: NonNullable<Post["audio"]> = {
	file: "audio/audio.m4a",
	hash: "a",
	origin: "mine",
	kind: "music",
	durationSec: 6,
	source: "song.m4a",
};

const approve = (ctx: Context) => run(scriptApprove.run({ post: SLUG }, ctx, YES));

const CAST = { config: { image: { model: "fake-cast" } } };

describe("the price of images before the user's approval", () => {
	it("should count the pictures approving would send, as the price after it does", async () => {
		// GIVEN a post in a world with a picture, whose beats name maria (2 pictures) or carry on
		const ctx = testContext(CAST);
		seedCharacter(ctx, "maria", "front", "side");
		seedWorld(ctx, "dream", { style: "pastel haze" });
		seedWorldPictures(ctx, "dream", "sky");
		await unapproved(ctx, beatsOf({ characters: ["maria"] }, { continues: true }, {}), {
			world: "dream",
		});

		// WHEN it's priced before the approval and after it
		const before = await run(images(ctx, ASKED));
		await approve(ctx);
		const after = await run(images(ctx, ASKED));

		// THEN each image counts its pictures: maria's and the world's, the world's and the beat before's
		expect(before.planned.map((item) => item.pictures)).toEqual([3, 2, 1]);
		// AND both prices are the same: 3 images at $0.02 and 6 pictures at $0.005
		expect(before.estimateUsd).toBeCloseTo(0.09);
		expect(before.planned).toEqual(after.planned);
	});

	it("should count a beat with no prompt as one image, with the picture it carries on from", async () => {
		// GIVEN beats 1 and 2 without a prompt, beat 1 carrying on from beat 0
		const ctx = testContext(CAST);
		const written = beatsOf({}, { continues: true }, {});
		await seedUpToDate(ctx, SLUG, {
			script: { file: "script.md", hash: "s" },
			audio: MUSIC,
			beats: {
				...written,
				items: written.items.map((beat) =>
					beat.index === 0 ? beat : Struct.omit(beat, ["prompt"]),
				),
			},
		});
		const files = filesOf(ctx);

		// WHEN its images are priced
		const { ports, calls } = makers();
		const result = await run(images(ctx, ASKED), ports);

		// THEN all three count, beat 1 with the image before it: 3 at $0.02 and 1 picture at $0.005
		expect(result.estimateUsd).toBeCloseTo(0.065);
		expect(result.waitsFor).toMatchObject({ what: "prompts" });
		expect(result.waitsFor?.why).toContain("beats 1, 2");
		// AND the next step is writing them, and the stand-ins never reach the post or a provider
		expect(result.nextSteps[0]).toMatchObject({ tool: "beat_set" });
		expect(filesOf(ctx)).toEqual(files);
		expect(calls()).toBe(0);
	});

	it("should count missing prompts on an approved post too", async () => {
		// GIVEN a post approved while beat 1 had no prompt
		const ctx = testContext();
		const written = beatsOf({}, {});
		await unapproved(ctx, {
			...written,
			items: written.items.map((beat) => (beat.index === 0 ? beat : Struct.omit(beat, ["prompt"]))),
		});
		await approve(ctx);

		// WHEN its images are priced, then asked for with yes
		const result = await run(images(ctx, ASKED));
		const error = await runFailure(images(ctx, YES));

		// THEN both count, and the real run still refuses
		expect(result.estimateUsd).toBeCloseTo(0.02);
		expect(result.waitsFor).toMatchObject({ what: "prompts" });
		expect(error.code).toBe("not-found");
	});

	it("should give the price of one image when there are no beats yet", async () => {
		// GIVEN a script to be recorded, so no beats
		const ctx = testContext();
		await unapproved(ctx, undefined);

		// WHEN its images are priced
		const error = await runFailure(images(ctx, ASKED));

		// THEN it fails with one image's price and the post's own next step
		expect(error.code).toBe("not-found");
		expect(error.message).toContain("One image costs about $0.01 with fake-fast.");
		expect(error.nextSteps[0]).toMatchObject(APPROVAL_STEP);
	});

	it("should price beats that have no script yet, and lead to the script", async () => {
		// GIVEN planned beats with prompts, and no script
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, { audio: MUSIC, beats: beatsOf({}, {}) });

		// WHEN its images are priced
		const result = await run(images(ctx, ASKED));

		// THEN both count, and the script comes next
		expect(result.estimateUsd).toBeCloseTo(0.02);
		expect(result.nextSteps[0]).toMatchObject({ tool: "script_set" });
	});

	it("should say what changed since the approval, and price it as it is now", async () => {
		// GIVEN an approved post whose beat 1 got another prompt
		const ctx = testContext();
		await unapproved(ctx, beatsOf({}, {}));
		await approve(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(mapBeats(post, (b) => (b.index === 1 ? { ...b, prompt: "a storm" } : b))),
			),
		);

		// WHEN its images are priced
		const result = await run(images(ctx, ASKED));

		// THEN it names the change and leads to the approval
		expect(result.estimateUsd).toBeCloseTo(0.02);
		expect(result.waitsFor?.why).toContain("the prompt of beat 1");
		expect(result.nextSteps[0]).toMatchObject(APPROVAL_STEP);
	});

	it("should lead to the approval when only a world's picture changed since", async () => {
		// GIVEN an approved post whose world got another picture, so the post still reads as approved
		const ctx = testContext(CAST);
		seedWorld(ctx, "dream", { style: "pastel haze" });
		seedWorldPictures(ctx, "dream", "sky");
		await unapproved(ctx, beatsOf({}), { world: "dream" });
		await approve(ctx);
		seedWorldPictures(ctx, "dream", "sea");

		// WHEN its image is priced, then asked for with yes
		const result = await run(images(ctx, ASKED));
		const error = await runFailure(images(ctx, YES));

		// THEN both pictures count, and the user's approval comes next, not the same dry run again
		expect(result.planned[0]?.pictures).toBe(2);
		expect(result.nextSteps).toEqual([expect.objectContaining(APPROVAL_STEP)]);
		// AND the real run refuses
		expect(error.code).toBe("needs-approval");
	});

	it("should say a look not picked yet may change the price", async () => {
		// GIVEN a storyteller's post with its prompts and no look
		const ctx = testContext();
		await unapproved(ctx, beatsOf({}, {}), { mode: "storyteller" });

		// WHEN its images are priced
		const result = await run(images(ctx, ASKED));

		// THEN it has a price, says the look may change it, and leads to the looks
		expect(result.estimateUsd).toBeCloseTo(0.02);
		expect(result.waitsFor?.why).toContain("The look isn't picked yet");
		expect(result.nextSteps[0]).toMatchObject({ tool: "world_offer" });
	});

	it("should count an image already paid for as free, and offer no fetch before the approval", async () => {
		// GIVEN beat 0 paid for and not fetched, then the approval taken off
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const { image, ports, calls } = makers();
		await leaveRequestSaved(ctx, SLUG, image, ports, { beat: "0" });
		withdrawApproval(ctx);
		const files = filesOf(ctx);
		const callsBefore = calls();

		// WHEN its images are priced
		const result = await run(images(ctx, ASKED), ports);

		// THEN only beat 1 costs, and the only step is the approval
		expect(result.estimateUsd).toBeCloseTo(0.01);
		expect(result.nextSteps).toEqual([expect.objectContaining(APPROVAL_STEP)]);
		// AND nothing was fetched or written
		expect(calls()).toBe(callsBefore);
		expect(filesOf(ctx)).toEqual(files);
	});

	it("should ask for the approval, not a fetch, when an image paid for is in the way", async () => {
		// GIVEN beat 0 paid for and not fetched, and the approval taken off
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const { image, ports } = makers();
		await leaveRequestSaved(ctx, SLUG, image, ports, { beat: "0" });
		withdrawApproval(ctx);

		// WHEN a reroll is priced, which that image would refuse once approved
		const error = await runFailure(generateImages(ctx, SLUG, { reroll: true }, true), ports);

		// THEN it says what's in the way, and points to the approval, not at fetching the image
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("already paid for");
		expect(error.fix).not.toContain("image generate");
	});

	it.each([
		{ flags: { try: true }, count: 2 },
		{ flags: { reroll: true }, count: 2 },
		{ flags: { beat: "1" }, count: 1 },
	])("should price $flags as asked", async ({ flags, count }) => {
		// GIVEN an unapproved post with two beats
		const ctx = testContext();
		await unapproved(ctx, beatsOf({}, {}));

		// WHEN it's priced with those flags, then run
		const result = await run(generateImages(ctx, SLUG, flags, true));
		const error = await runFailure(generateImages(ctx, SLUG, flags));

		// THEN the price counts what they'd make, and the run refuses
		expect(result.estimateUsd).toBeCloseTo(count * 0.01);
		expect(error.code).toBe("needs-approval");
	});

	it.each([
		{ why: "a cap", ctx: { config: { caps: { dailyUsd: 0.001 } } }, names: "caps.dailyUsd" },
		{ why: "a setting", ctx: { settingsIssues: [BROKEN_CONFIG] }, names: "config.json" },
		{ why: "a missing key", ctx: {}, names: "FAKE_IMAGES_KEY" },
	])(
		"should ask the user about $why first, then for the approval",
		async ({ why, ctx: settings, names }) => {
			// GIVEN an unapproved post whose real run something else would stop too
			const ctx = testContext(settings);
			await unapproved(ctx, beatsOf({}, {}));
			const keys =
				why === "a missing key" ? [{ env: "FAKE_IMAGES_KEY", keychain: "fake-images" }] : [];

			// WHEN its images are priced
			const result = await run(
				images(ctx, ASKED),
				fakePorts({ imageMaker: fakeImageMaker({ keys }) }),
			);

			// THEN the price is there, and doesn't fit
			expect(result.estimateUsd).toBeCloseTo(0.02);
			expect(result.budget?.fits).toBe(false);
			// AND the user's fix comes first and the approval last
			expect(result.nextSteps[0]).toMatchObject({ by: "user" });
			expect(result.nextSteps[0]?.note).toContain(names);
			expect(result.nextSteps.at(-1)).toMatchObject(APPROVAL_STEP);
		},
	);

	it("should fail with its repair when a character has no pictures or a world can't be read", async () => {
		// GIVEN one post naming a character without pictures, another in a world whose
		// `style` is misspelt
		const cast = testContext(CAST);
		await unapproved(cast, beatsOf({ characters: ["maria"] }));
		const lost = testContext(CAST);
		seedWorld(lost, "dream", { stile: "pastel haze" });
		await unapproved(lost, beatsOf({}), { world: "dream" });

		// WHEN each is priced
		const noPictures = await runFailure(images(cast, ASKED));
		const noWorld = await runFailure(images(lost, ASKED));

		// THEN each names what to repair
		expect(noPictures.fix).toContain("character add --name maria");
		expect(noWorld.message).toContain("dream");
		expect(noWorld.code).not.toBe("needs-approval");
	});

	it("should cost nothing when every image is there, and still wait for the approval", async () => {
		// GIVEN a post with its images made, then the approval taken off
		const ctx = testContext();
		await unapproved(ctx, beatsOf({}, {}));
		await approve(ctx);
		await run(images(ctx, YES));
		withdrawApproval(ctx);

		// WHEN it's priced, then run without yes
		const result = await run(images(ctx, ASKED));
		const error = await runFailure(images(ctx, NO_YES));

		// THEN it costs $0 and leads to the approval, and the run refuses
		expect(result.estimateUsd).toBe(0);
		expect(result.nextSteps[0]).toMatchObject(APPROVAL_STEP);
		expect(error.code).toBe("needs-approval");
	});
});

describe("the price of music before the user's approval", () => {
	it("should lead to music under the post's own audio, though an image is still to fetch", async () => {
		// GIVEN a post with the user's own audio, a music: line, an image paid for and no approval
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const { image, ports } = makers();
		await leaveRequestSaved(ctx, SLUG, image, ports, { beat: "0" });
		await saveScript(ctx, "music: slow warm piano\nA story told in pictures.");
		await run(updatePost(ctx, SLUG, "test", (post) => Effect.succeed({ ...post, audio: MUSIC })));

		// WHEN music for the whole post is priced
		const error = await runFailure(
			audioMusic.run({ post: SLUG, under: false, seconds: 30, model: undefined }, ctx, ASKED),
			ports,
		);

		// THEN it says what audio is in the way and to go under it, not that the approval is missing
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("--under");
	});
});

describe("the price of a voice-over before the user's approval", () => {
	const voice = (ctx: Context, mode: RunMode) => audioVoice.run({ post: SLUG }, ctx, mode);

	it("should lead to the approval when the voice changed since", async () => {
		// GIVEN an approved script, and its voice replaced in the brand since
		const ctx = withNarrator();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "voice: narrator\nHello there.");
		await approve(ctx);
		const changed: Context = {
			...ctx,
			brand: { voices: { narrator: { ...NARRATOR, voiceId: "v-bright" } } },
		};

		// WHEN it's priced, then asked for with yes
		const result = await run(voice(changed, ASKED));
		const error = await runFailure(voice(changed, YES));

		// THEN it's priced with the voice as it is now, and the approval comes next
		expect(result.estimateUsd).toBeCloseTo(0.0012);
		expect(result.nextSteps).toEqual([expect.objectContaining(APPROVAL_STEP)]);
		expect(error.code).toBe("needs-approval");
		// AND on a Mac, on the review page first, saying that approving isn't a yes to paying
		const onMac = { ...changed, ownerPrompt: macThatSays({ answer: "yes" }).ownerPrompt };
		const { nextSteps } = await run(voice(onMac, ASKED));
		expect(nextSteps).toEqual(pageThenTerminal(SLUG));
		for (const step of nextSteps) expect(step.note).toMatch(/approving/iu);
	});

	it("should lead to the approval after a voice changed, though beats came since", async () => {
		// GIVEN an approved voice-over, beats planned from it since, then another voice in the library
		const ctx = withNarrator();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "voice: narrator\nHello there.");
		await approve(ctx);
		await run(voice(ctx, YES));
		await run(
			updatePost(ctx, SLUG, "test", (post) => Effect.succeed({ ...post, beats: beatsOf({}, {}) })),
		);
		const changed: Context = {
			...ctx,
			brand: { voices: { narrator: { ...NARRATOR, voiceId: "v-bright" } } },
		};

		// WHEN the new voice is priced
		const result = await run(voice(changed, ASKED));

		// THEN the approval comes first, not a step for the audio it replaces
		expect(result.waitsFor?.what).toBe("approval");
		expect(result.nextSteps[0]).toMatchObject(APPROVAL_STEP);
	});

	it("should ask to save the script again when script.md was edited by hand", async () => {
		// GIVEN an unapproved script whose file changed since it was saved
		const ctx = withNarrator();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "voice: narrator\nHello there.");
		writeFileSync(join(postDir(ctx, SLUG), "script.md"), "voice: narrator\nSomething else.");

		// WHEN it's priced
		const error = await runFailure(voice(ctx, ASKED));

		// THEN the script has to be saved again first
		expect(error.fix).toContain("script set");
	});

	it("should ask the agent to shorten a script too long, since it isn't approved", async () => {
		// GIVEN an unapproved script that reads past every platform's limit
		const ctx = withNarrator();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, `voice: narrator\n${"word ".repeat(900)}`);

		// WHEN it's priced
		const result = await run(voice(ctx, ASKED));

		// THEN each warning's fix is the agent's to make, not the user's approval
		expect(result.lengthWarnings?.length).toBeGreaterThan(0);
		for (const warning of result.lengthWarnings ?? [])
			expect(warning.fix).toMatchObject({ tool: "script_set" });
	});
});
