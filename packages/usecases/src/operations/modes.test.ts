// Modes: a post keeps the mode it was created with, storyteller posts read in plain words, the next
// step follows the mode, and no mode changes an approval, a cap or a confirmation.

import type { Mode } from "@shorts-studio/domain/mode";
import type { Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { UP_TO_DATE } from "../manifest/freshness.ts";
import { readPost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages } from "../test/images.ts";
import { stepsOf } from "../test/post-status.ts";
import { type PostFields, readyForImages, seedPost, withDraft } from "../test/posts.ts";
import { beatPlan } from "./beat.ts";
import { imageGenerate } from "./image.ts";
import { postCreate } from "./post.ts";
import { postShow } from "./post-show.ts";

const MODE = { dryRun: false, confirmed: true } as const;
const MODES: ReadonlyArray<Mode> = ["storyteller", "creator", "explorer"];

const create = (ctx: Context, post: string, mode?: Mode) =>
	run(
		postCreate.run(
			{ post, title: undefined, notes: undefined, brand: undefined, world: undefined, mode },
			ctx,
			MODE,
		),
	);

const show = (ctx: Context, post: string) => run(postShow.run({ post }, ctx, MODE));

/** `post show`'s text, as the terminal prints it. */
const textOf = (shown: Awaited<ReturnType<typeof show>>): string => postShow.render?.(shown) ?? "";

/** A post as `fields` say, with no file behind it: enough for `nextStepsOf`. */
const postWith = (fields: PostFields): Post => ({
	manifestVersion: 1,
	slug: "2026-12-12-story",
	createdAt: "2026-12-12T09:00:00.000Z",
	revision: 1,
	...fields,
});

describe("a post's mode", () => {
	it("should record the mode asked for, and the person's otherwise", async () => {
		// GIVEN a person whose mode is creator
		const ctx = testContext({ config: { mode: "creator" } });

		// WHEN one post is created to play for a day, and another as usual
		const tryout = await create(ctx, "tryout", "explorer");
		const usual = await create(ctx, "usual");

		// THEN the first is an explorer post and the second a creator one
		expect((await show(ctx, tryout.slug)).mode).toBe("explorer");
		expect((await show(ctx, usual.slug)).mode).toBe("creator");
	});

	it("should keep a post's mode when the person's changes later", async () => {
		// GIVEN a post created while the person was a storyteller
		const before = testContext({ config: { mode: "storyteller" } });
		const { slug } = await create(before, "grandma");

		// WHEN the person becomes a creator
		const after = { ...before, config: { mode: "creator" as const } };

		// THEN the post stays a storyteller post
		expect((await show(after, slug)).mode).toBe("storyteller");
	});

	it("should read a post made before modes as creator, recording nothing", async () => {
		// GIVEN a post with no mode in its post.json
		const ctx = testContext();
		await seedPost(ctx, "2026-12-12-old", readyForImages());

		// WHEN it is shown
		const shown = await show(ctx, "2026-12-12-old");

		// THEN it's a creator post, and its manifest still has no mode
		expect(shown.mode).toBe("creator");
		expect((await Effect.runPromise(readPost(ctx, "2026-12-12-old"))).mode).toBeUndefined();
	});
});

describe("plain words", () => {
	const story = (mode: Mode): PostFields => ({
		mode,
		beats: {
			inputHash: "b",
			items: [
				{ index: 0, start: 0, end: 1, text: "one", moment: "hook", motion: "push-slow" },
				{ index: 1, start: 1, end: 3, text: "two", moment: "setup", continues: true },
			],
		},
	});

	it("should name moments and motion in plain words on a storyteller post, and keep the JSON's own", async () => {
		// GIVEN a storyteller post whose opening slowly zooms in
		const ctx = testContext();
		await seedPost(ctx, "2026-12-12-story", story("storyteller"));

		// WHEN it is shown
		const shown = await show(ctx, "2026-12-12-story");

		// THEN its text speaks of the opening and a slow zoom in, and its JSON keeps hook and push-slow
		expect(textOf(shown)).toContain("the opening: slow zoom in");
		expect(textOf(shown)).toContain("beat 1: setting the scene, slow zoom in, carries on");
		expect(shown.words?.[0]).toEqual({ beat: 0, moment: "opening", motion: "slow zoom in" });
		const beat = (shown.manifest as Post).beats?.items[0];
		expect([beat?.moment, beat?.motion]).toEqual(["hook", "push-slow"]);
	});

	it("should call only the first beat the opening, however many beats the hook spans", async () => {
		// GIVEN a storyteller post whose hook spans beats 0 and 1
		const ctx = testContext();
		await seedPost(ctx, "2026-12-12-story", {
			mode: "storyteller",
			beats: {
				inputHash: "b",
				items: [
					{ index: 0, start: 0, end: 1, text: "one", moment: "hook" },
					{ index: 1, start: 1, end: 2, text: "two", moment: "hook" },
				],
			},
		});

		// WHEN it is shown
		const text = textOf(await show(ctx, "2026-12-12-story"));

		// THEN beat 0 is the opening, and beat 1 is named by its number and moment
		expect(text).toContain("the opening: quick zoom in");
		expect(text).toContain("beat 1: opening, quick zoom in");
	});

	it("should keep a creator post's text in the CLI's own words", async () => {
		// GIVEN the same beats on a creator post
		const ctx = testContext();
		await seedPost(ctx, "2026-12-12-story", story("creator"));

		// WHEN it is shown
		const text = textOf(await show(ctx, "2026-12-12-story"));

		// THEN no plain words are listed
		expect(text).not.toContain("the opening");
	});
});

describe("the next step by mode", () => {
	const PICKED = { world: "daylight", attempt: "a1", at: "2026-12-12T10:00:00.000Z" };
	const prompts = readyForImages();
	const unapproved: PostFields = {
		...prompts,
		...(prompts.script === undefined ? {} : { script: { file: "script.md", hash: "s" } }),
		world: "daylight",
	};

	it("should offer looks to a storyteller post with the brand's world and no look picked", () => {
		// GIVEN a storyteller post with prompts, the brand's world, and no look picked
		const post = postWith({ ...unapproved, mode: "storyteller" });

		// WHEN its next step is worked out
		const [step] = stepsOf(post, UP_TO_DATE);

		// THEN it's a dry run of world offer, with the worlds for the agent to fill in
		expect([step?.tool, step?.args?.["dryRun"], step?.fill]).toEqual([
			"world_offer",
			true,
			["name"],
		]);
	});

	it("should ask the user to pick once looks are offered", () => {
		// GIVEN a storyteller post whose opening was offered in two worlds
		const post = postWith({ ...unapproved, mode: "storyteller" });

		// WHEN its next step is worked out
		const [step] = stepsOf(post, { ...UP_TO_DATE, offeredWorlds: ["daylight", "dream"] });

		// THEN it's the user's pick
		expect([step?.by, step?.cli]).toEqual([
			"user",
			"shorts-studio world pick --post 2026-12-12-story --name <world>",
		]);
	});

	it("should not offer looks to a storyteller fork", () => {
		// GIVEN a storyteller post forked from another
		const post = postWith({ ...unapproved, mode: "storyteller", forkedFrom: "2026-12-11-grandma" });

		// WHEN its next step is worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN it goes on to the user's approval of the script
		expect(steps.map((step) => step.tool)).not.toContain("world_offer");
		expect(steps[0]?.cli).toBe("shorts-studio script approve --post 2026-12-12-story");
	});

	it("should finish a storyteller's approved draft as the final video", () => {
		// GIVEN a storyteller post whose draft the user approved
		const post = postWith({
			...withDraft(),
			mode: "storyteller",
			review: { decision: "approve", at: "2026-12-12T20:00:00.000Z", draftHash: "d1" },
		});

		// WHEN its next step is worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN it's post finalize with the draft, not CapCut
		expect(steps.map((step) => step.tool)).toEqual(["post_finalize"]);
		expect(steps[0]?.note).toContain("draft.mp4");
	});

	it("should speak of looks and the opening when a storyteller post's world can't be read", () => {
		// GIVEN a storyteller post ready for its draft, whose world can't be read
		const { draft: _, ...images } = withDraft();
		const post = postWith({ ...images, mode: "storyteller", lookPicked: PICKED });
		const notesWhen = (why: "gone" | "broken" | "unopenable") =>
			stepsOf(post, {
				...UP_TO_DATE,
				unreadableWorlds: [
					{ why, name: "daylight", file: "daylight.json", problem: "a typo", beats: [0, 1] },
				],
			}).map((step) => step.note);

		// WHEN its next steps are worked out for each reason
		// THEN the notes say look and the opening, never world and beat 0
		expect(notesWhen("gone").slice(0, 3)).toEqual([
			"the user puts daylight.json back: the look daylight, on the opening and beat 1, is gone",
			"makes the look again, as the user says it was, never one you invent: post history has how each picture in it was described, with the brand's own look at the end, the image model, and what it was told to leave out if it was sent that, for the user to say yes to. Ask how the look moved and was coloured in the video, which isn't kept there. Pictures already made stay; if the look had example pictures and they're gone too, the story needs the user's OK again, and its pictures may be made and paid for again",
			'once the user chose another look for the opening and beat 1 (world list), each as {"beat": 0, "world": "<world>"}: the story then needs the user\'s OK again, and pictures made in the old look are made and paid for again, except ones the user brought. One the user picked stays only if neither look has example pictures and the picture it carries on from stays too',
		]);
		expect(notesWhen("broken")[0]).toBe(
			"the look daylight, on the opening and beat 1, has a mistake in it (a typo). This saves nothing: tell the user what's wrong and what it would change, and save only after their yes",
		);
		expect(notesWhen("unopenable")[0]).toBe(
			"the user makes daylight.json readable: the look daylight, on the opening and beat 1, can't be opened",
		);
	});

	it("should point an explorer with images at trying other looks before the draft", () => {
		// GIVEN an explorer post whose beats all have images, no tries, and no draft
		const { draft: _, ...images } = withDraft();
		const post = postWith({ ...images, mode: "explorer" });

		// WHEN its next step is worked out
		const [step] = stepsOf(post, UP_TO_DATE);

		// THEN it's a dry run of image generate --try
		expect([step?.tool, step?.args?.["try"], step?.args?.["dryRun"]]).toEqual([
			"image_generate",
			true,
			true,
		]);
	});
});

describe("beat plan by mode", () => {
	const music: PostFields = {
		audio: {
			file: "audio/audio.m4a",
			hash: "a",
			origin: "mine",
			kind: "music",
			durationSec: 6,
			source: "song.m4a",
		},
	};

	it.each(MODES)("should link the beats of a storyteller post only (%s)", async (mode) => {
		// GIVEN a post in this mode with music to cut
		const ctx = testContext();
		await seedPost(ctx, "2026-12-12-plan", { ...music, mode });

		// WHEN its beats are planned
		const planned = await run(
			beatPlan.run({ post: "2026-12-12-plan", byMoment: false, force: false }, ctx, MODE),
			fakePorts(),
		);

		// THEN a storyteller's beats after the first continue, and no other mode's do
		const continuing = planned.beats.filter((beat) => beat.continues === true).map((b) => b.index);
		const expected = mode === "storyteller" ? planned.beats.slice(1).map((b) => b.index) : [];
		expect(continuing).toEqual(expected);
		expect(planned.beats[0]?.continues).toBeUndefined();
	});
});

describe("modes and the user's decisions", () => {
	/** Each gated command, run on a post in `mode`; the code it ends with. */
	const gated = async (mode: Mode) => {
		const unapproved = testContext();
		await seedPost(unapproved, "2026-12-12-gate", {
			...readyForImages(),
			script: { file: "script.md", hash: "s" },
			mode,
		});
		const overCap = testContext({ config: { caps: { postUsd: 0.001 } } });
		await seedPost(overCap, "2026-12-12-gate", { ...readyForImages(), mode });
		const unconfirmed = testContext();
		await seedPost(unconfirmed, "2026-12-12-gate", { ...readyForImages(), mode });
		return {
			unapproved: (await runFailure(generateImages(unapproved, "2026-12-12-gate"))).code,
			overCap: (await runFailure(generateImages(overCap, "2026-12-12-gate"))).code,
			unconfirmed: (await runFailure(imageRunWithout(unconfirmed, "2026-12-12-gate"))).code,
		};
	};

	it("should gate every mode exactly the same", async () => {
		// GIVEN the same gated commands on a storyteller, a creator and an explorer post
		// WHEN each is run
		const results = await Promise.all(MODES.map(gated));

		// THEN every mode stops at the same gate with the same code
		expect(results).toEqual(
			MODES.map(() => ({
				unapproved: "needs-approval",
				overCap: "over-budget",
				unconfirmed: "needs-confirmation",
			})),
		);
	});
});

/** `image generate` that would pay, run without the CLI's `--yes`. */
const imageRunWithout = (ctx: Context, post: string) =>
	imageGenerate.run(
		{
			post,
			beat: undefined,
			reroll: false,
			model: undefined,
			try: false,
			world: undefined,
			experiment: undefined,
		},
		ctx,
		{ dryRun: false, confirmed: false },
	);
