// The steps that send the user to the review page, against what the page then lists: one may not
// name a decision the other doesn't offer.

import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NextStep, ShortsError } from "@shorts-studio/kernel";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import {
	askToApproveBeforeFetching,
	type Context,
	postDir,
	readPost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Ports } from "../app-ports.ts";
import { audioMusic } from "../operations/audio-music.ts";
import { audioVoice } from "../operations/audio-voice.ts";
import { capcutExport } from "../operations/capcut.ts";
import { carouselRender } from "../operations/carousel-render.ts";
import { imageExport } from "../operations/image-export.ts";
import { postHistory } from "../operations/post-history.ts";
import { postShow } from "../operations/post-show.ts";
import { scriptApprove } from "../operations/script.ts";
import { seedWithImages, setSlides, slideInputs } from "../test/carousel.ts";
import { fakePorts } from "../test/fakes.ts";
import { generateImages } from "../test/images.ts";
import {
	type PostFields,
	readyForImages,
	SAVED_SCRIPT,
	seedPost,
	seedUpToDate,
	withDraft,
} from "../test/posts.ts";
import { expectValidStep, pageThenTerminal } from "../test/steps.ts";
import { decisionsOf } from "./inbox.ts";
import { readPostView } from "./view.ts";

const SLUG = "2027-01-01-page-first";
const MODE = { dryRun: false, confirmed: true };
const FINAL: PostFields = {
	final: { file: "final.mp4", hash: "f", at: "2027-01-01T10:00:00.000Z" },
};

/** A Mac that can ask its owner, and never does here. */
const onMac = (): Context =>
	testContext({
		ownerPrompt: { ...noOwnerPrompt, available: Effect.succeed({ available: true }) },
	});

const run = <A, E>(effect: Effect.Effect<A, E, Ports>): Promise<A> =>
	Effect.runPromise(Effect.provide(effect, fakePorts()));

const stepsOf = async (ctx: Context): Promise<ReadonlyArray<NextStep>> =>
	(await run(postShow.run({ post: SLUG }, ctx, MODE))).nextSteps;

/** The decisions `steps` send the user to the page for. */
const sentToPage = (steps: ReadonlyArray<NextStep>) =>
	steps.filter(({ tool }) => tool === "review_serve").map(({ decision }) => decision);

/** The decisions the page lists, by their command. */
const COMMANDS = {
	script: "script approve",
	draft: "post review",
	carousel: "carousel review",
	look: "world pick",
	attempts: "attempt pick",
} as const;

const listedOnPage = async (ctx: Context) => {
	const post = await Effect.runPromise(readPost(ctx, SLUG));
	const { entries } = await run(decisionsOf(ctx, post));
	return entries.map(({ kind }) => COMMANDS[kind]);
};

const renderSlides = async (ctx: Context) => {
	await seedWithImages(ctx, SLUG);
	await setSlides(ctx, SLUG, slideInputs());
	await run(
		carouselRender.run(
			{ post: SLUG, platform: "tiktok", aspect: undefined, force: false },
			ctx,
			MODE,
		),
	);
};

describe("next steps and the review page", () => {
	it.each<[string, (ctx: Context) => Promise<unknown>, string]>([
		[
			"a script nobody approved",
			(ctx) => seedPost(ctx, SLUG, { script: SAVED_SCRIPT }),
			"script approve",
		],
		["a draft nobody reviewed", (ctx) => seedUpToDate(ctx, SLUG, withDraft()), "post review"],
	])("should agree on %s", async (_, seed, decision) => {
		// GIVEN such a post, on a Mac that can ask its owner
		const ctx = onMac();
		await seed(ctx);

		// WHEN its next steps are asked for
		const steps = await stepsOf(ctx);

		// THEN the first sends the user to the page for what the page lists, the terminal beside it
		expect(sentToPage(steps)).toEqual([decision]);
		expect(await listedOnPage(ctx)).toEqual([decision]);
		expect(steps).toEqual([
			expect.objectContaining({ tool: "review_serve", args: { post: SLUG } }),
			expect.objectContaining({ by: "user", or: true }),
		]);
		for (const step of steps) expectValidStep(step, decision);
	});

	it("should agree on rendered slides", async () => {
		// GIVEN TikTok slides the user hasn't reviewed
		const ctx = onMac();
		await renderSlides(ctx);

		// WHEN the post's next steps are asked for
		const steps = await stepsOf(ctx);

		// THEN the page takes them, and the command names the render they'd look at
		expect(sentToPage(steps)).toContain("carousel review");
		expect(await listedOnPage(ctx)).toContain("carousel review");
		const terminalStep = steps.find(
			({ by, decision }) => by === "user" && decision === "carousel review",
		);
		expect(terminalStep?.cli).toMatch(/--platform tiktok --render \w+ --decision <decision>$/u);
	});

	it("should ask nothing of a final video on either side", async () => {
		// GIVEN a final video whose draft was rendered again since
		const ctx = onMac();
		await seedUpToDate(ctx, SLUG, { ...withDraft(), ...FINAL });

		// WHEN both are asked
		// THEN neither has a decision
		expect(sentToPage(await stepsOf(ctx))).toEqual([]);
		expect(await listedOnPage(ctx)).toEqual([]);
	});

	it("should refuse a CapCut export by sending the user to the draft on the page", async () => {
		// GIVEN a draft nobody reviewed
		const ctx = onMac();
		await seedUpToDate(ctx, SLUG, withDraft());

		// WHEN an agent exports it
		const error = await run(
			Effect.flip(capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE)),
		);

		// THEN the steps and the fix put the page before the terminal
		expect(error).toMatchObject({ code: "needs-approval" });
		const { fix, nextSteps } = error as { fix: string; nextSteps: ReadonlyArray<NextStep> };
		expect(sentToPage(nextSteps)).toEqual(["post review"]);
		expect(fix.indexOf("review serve")).toBeGreaterThan(0);
		expect(fix.indexOf("review serve")).toBeLessThan(fix.indexOf("post review"));
	});

	/** Each run that waits for the script's approval, on `ctx`. */
	const BEFORE_APPROVAL = {
		"image generate": (ctx: Context) => generateImages(ctx, SLUG),
		"image export": (ctx: Context) =>
			imageExport.run(
				{ post: SLUG, for: "midjourney", beat: undefined, missing: false },
				ctx,
				MODE,
			),
		"audio voice": (ctx: Context) => audioVoice.run({ post: SLUG }, ctx, MODE),
		"audio music": (ctx: Context) =>
			audioMusic.run({ post: SLUG, seconds: 20, under: false, model: undefined }, ctx, MODE),
	} as const;
	type Run = keyof typeof BEFORE_APPROVAL;
	const RUNS = Object.keys(BEFORE_APPROVAL) as ReadonlyArray<Run>;
	const refusalOf = async (ctx: Context, name: Run) =>
		(await run(
			Effect.flip(BEFORE_APPROVAL[name](ctx) as Effect.Effect<unknown, ShortsError, Ports>),
		)) as ShortsError;

	it.each(RUNS)("should have %s ask for the approval on the page first", async (name) => {
		// GIVEN a script nobody approved, on a Mac that can ask its owner
		const ctx = onMac();
		const { script: _, ...beats } = readyForImages();
		await seedPost(ctx, SLUG, { ...beats, script: SAVED_SCRIPT });

		// WHEN the run is tried, there and where nothing can confirm
		const refused = await refusalOf(ctx, name);
		const elsewhere = await refusalOf({ ...ctx, ownerPrompt: noOwnerPrompt }, name);

		// THEN the page comes before the terminal, in the steps and in the fix
		expect(refused.code).toBe("needs-approval");
		expect(refused.nextSteps).toEqual(pageThenTerminal(SLUG));
		expect(refused.fix).toMatch(/review serve --post .* or they run it in their own terminal/u);
		// AND elsewhere only the terminal is named
		expect(sentToPage(elsewhere.nextSteps)).toEqual([]);
		expect(elsewhere.nextSteps).toHaveLength(1);
		expect(elsewhere.fix).not.toContain("review serve");
	});

	it.each(RUNS)("should have %s ask for a script first when the post has none", async (name) => {
		// GIVEN a post with no script, which the page has nothing of to approve
		const ctx = onMac();
		const { script: _, ...beats } = readyForImages();
		await seedPost(ctx, SLUG, beats);

		// WHEN the run is tried
		const refused = await refusalOf(ctx, name);

		// THEN the step is to save one, and nobody is sent to an empty page
		expect(refused.nextSteps).toEqual([
			expect.objectContaining({ by: "agent", tool: "script_set", fill: ["text"] }),
		]);
		expect(await listedOnPage(ctx)).toEqual([]);
	});

	it.each([
		["edited by hand", (file: string) => writeFileSync(file, "Another story.\n"), "file"],
		["gone", (file: string) => rmSync(file), "text"],
	] as const)(
		"should save a script.md that's %s, then name the page, when the terminal refuses it",
		async (_, spoil, arg) => {
			// GIVEN a Mac that can ask its owner, and a script whose file isn't the saved text
			const ctx = onMac();
			await seedPost(ctx, SLUG, { script: SAVED_SCRIPT });
			spoil(join(postDir(ctx, SLUG), "script.md"));

			// WHEN the user approves it in their terminal
			const refused = await run(Effect.flip(scriptApprove.run({ post: SLUG }, ctx, MODE)));

			// THEN nothing is approved, and the steps are those of any approval, the save in front
			expect(refused.code).toBe("stale");
			const [save, ...asking] = refused.nextSteps;
			expect(save).toMatchObject({ by: "agent", tool: "script_set" });
			expect(Object.keys(save?.args ?? {})).toContain(arg);
			expect(asking).toEqual(pageThenTerminal(SLUG));
			// AND the words speak to the person who ran it, in the same order
			expect(refused.fix).toMatch(
				/^Save .*script set.*review page .*review serve.*or here: shorts-studio script approve/u,
			);
			expect(refused.fix).not.toContain("Ask the user");
		},
	);

	it("should ask for the approval on the page before it fetches what's paid for", async () => {
		// GIVEN a Mac that can ask its owner, and a script nobody approved
		const ctx = onMac();
		const post = await seedPost(ctx, SLUG, { script: SAVED_SCRIPT });

		// WHEN a free fetch waits for the approval
		const { fix, nextSteps } = await run(askToApproveBeforeFetching(ctx, post));

		// THEN the page comes first, and it says that the fetch then costs nothing
		expect(nextSteps).toEqual(pageThenTerminal(SLUG));
		expect(nextSteps[0]?.note).toContain("fetched at no cost");
		expect(fix).toContain("fetched at no cost");
	});

	it("should say a script's price once, in the step that sends the user to the page", async () => {
		// GIVEN a script nobody approved
		const ctx = onMac();
		await seedPost(ctx, SLUG, { script: SAVED_SCRIPT });

		// WHEN the post is shown
		const [page, terminal] = await stepsOf(ctx);

		// THEN only the first has the price, and that approving spends nothing
		expect(page?.note).toContain("Approving spends nothing");
		expect(terminal?.note).toBe("if they'd rather: the user's decision, in their own terminal");
	});

	it("should not send the page's own reader to the page", async () => {
		// GIVEN a draft nobody reviewed, shown on the page
		const ctx = onMac();
		await seedUpToDate(ctx, SLUG, withDraft());

		// WHEN the page words what comes next
		const { next } = await run(readPostView(ctx, SLUG));

		// THEN it names the command alone
		expect(next).toContain("post review");
		expect(next).not.toContain("review serve");
	});

	it("should name no way to pick in post history when there's nothing else to pick", async () => {
		// GIVEN a post with no attempts
		const ctx = onMac();
		await seedPost(ctx, SLUG, { script: SAVED_SCRIPT });

		// WHEN its history is asked for
		const { pickSteps } = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE));

		// THEN there are no steps to pick
		expect(pickSteps).toEqual([]);
	});
});
