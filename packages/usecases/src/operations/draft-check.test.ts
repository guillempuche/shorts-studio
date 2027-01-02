import { rmSync } from "node:fs";
import { join } from "node:path";
import { reportOf } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { mapBeats, postDir, readPost, updatePost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import { NO_HINTS } from "../draft-hints.ts";
import { legacyDraftInputHash, ownInputsMatch } from "../render/freshness.ts";
import { beatClip } from "../test/clip-tools.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { lastingAudio, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { captionFix } from "./caption.ts";
import { draftRender } from "./draft.ts";
import { draftCheck } from "./draft-check.ts";
import { postReview } from "./post-review.ts";
import { scriptSet } from "./script.ts";

const SLUG = "2026-11-04-check";
const MODE = { dryRun: false, confirmed: true } as const;

/** A draft waiting for review over twelve steady words, and a drawer that measures. */
const seeded = async (ctx: Context, drawer = fakeLayoutDrawer()) => {
	await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(12));
	return fakePorts({ layoutDrawer: drawer });
};

const setHook = (ctx: Context, hook: string) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed({
				...post,
				script: { ...(post.script as NonNullable<typeof post.script>), hook },
			}),
		),
	);

const check = (ctx: Context) => draftCheck.run({ post: SLUG }, ctx, MODE);

describe("draft check", () => {
	it("should pass a draft as grouping makes it, exiting 0", async () => {
		// GIVEN a draft with every beat's image and steady captions
		const ctx = testContext();
		const ports = await seeded(ctx);

		// WHEN it's checked
		const result = await run(check(ctx), ports);

		// THEN nothing is wrong and nothing was skipped
		expect(result).toEqual({ problems: [], skipped: [] });
	});

	it("should report a caption a fix took over 42 characters, by its words and start", async () => {
		// GIVEN word 5 fixed to 40 characters
		const ctx = testContext();
		const ports = await seeded(ctx);
		await run(
			captionFix.run({ post: SLUG, word: 5, text: "x".repeat(40), drop: false }, ctx, MODE),
			ports,
		);

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN it fails with code problems, naming the caption and by how many characters
		expect(error.code).toBe("problems");
		expect(reportOf(error).problems).toContainEqual({
			where: "words 4–7 (0:01.4)",
			what: "too many characters",
			amount: 7,
			unit: "characters",
		});
	});

	it("should name a beat with nothing to show", async () => {
		// GIVEN beat 1's image file gone
		const ctx = testContext();
		const ports = await seeded(ctx);
		rmSync(join(postDir(ctx, SLUG), "images/beat-01.jpg"));

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN beat 1 is named
		expect(reportOf(error).problems).toContainEqual({
			where: "beat 1 (0:02.0)",
			what: "no image or clip",
		});
	});

	it("should name a beat whose clip's working copy is gone, though it still has an image", async () => {
		// GIVEN beat 1 with its image and a clip whose working copy isn't on this machine
		const ctx = testContext();
		const ports = await seeded(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (beat) => (beat.index === 1 ? { ...beat, clip: beatClip() } : beat)),
				),
			),
		);

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN beat 1 is named, as draft render would refuse it
		expect(reportOf(error).problems).toContainEqual({
			where: "beat 1 (0:02.0)",
			what: "its clip's working copy is gone (clip import it again)",
		});
	});

	it("should report emoji with ASS, and not with Takumi", async () => {
		// GIVEN a hook with 🔥
		const ctx = testContext();
		const ports = await seeded(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					script: { ...(post.script as NonNullable<typeof post.script>), hook: "This is 🔥 news" },
				}),
			),
		);

		// WHEN it's checked with ASS, then with Takumi
		const withAss = await runFailure(check(ctx), ports);
		const withTakumi = await run(
			check(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// THEN only ASS reports the hook's emoji
		expect(reportOf(withAss).problems?.[0]?.where).toBe("the hook");
		expect(withTakumi.problems).toEqual([]);
	});

	it("should report text past its box, measured", async () => {
		// GIVEN large captions, and word 5 fixed to a long word that takes them past their box
		const ctx = testContext({ brand: { look: { textSize: 160 } } });
		const ports = await seeded(ctx);
		await run(
			captionFix.run({ post: SLUG, word: 5, text: "w".repeat(42), drop: false }, ctx, MODE),
			ports,
		);

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN the caption's overflow is named in pixels
		expect(reportOf(error).problems).toContainEqual(
			expect.objectContaining({ where: "words 4–7 (0:01.4)", unit: "px" }),
		);
	});

	it("should report a link wider than its box only with libass, which can't break it", async () => {
		// GIVEN word 5 fixed to a link
		const ctx = testContext();
		const ports = await seeded(ctx);
		const link = "https://example.com/walks/map";
		await run(captionFix.run({ post: SLUG, word: 5, text: link, drop: false }, ctx, MODE), ports);

		// WHEN the draft is checked with each text renderer
		const withAss = await runFailure(check(ctx), ports);
		const withTakumi = await run(
			check(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// THEN libass's report names the link and what to do, and Takumi finds nothing wrong
		expect(withTakumi.problems).toEqual([]);
		expect(reportOf(withAss).problems?.filter(({ what }) => what.includes(link))).toEqual([
			{
				where: "words 4–7 (0:01.4)",
				what: expect.stringMatching(/can run off the screen.*shorter link/u),
				amount: expect.any(Number),
				unit: "px",
			},
		]);
	});

	it("should report a word that wraps at its hyphens with Takumi, and not with libass", async () => {
		// GIVEN word 5 fixed to a long word with hyphens, wider than its box
		const ctx = testContext();
		const ports = await seeded(ctx);
		const text = "well-known-and-much-loved-walks";
		await run(captionFix.run({ post: SLUG, word: 5, text, drop: false }, ctx, MODE), ports);

		// WHEN the draft is checked with each text renderer
		const withAss = await runFailure(check(ctx), ports);
		const withTakumi = await run(
			check(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// THEN only libass's report names it, with no amount, which isn't measured
		expect(withTakumi.problems).toEqual([]);
		expect(reportOf(withAss).problems).toEqual([
			{ where: "words 4–7 (0:01.4)", what: expect.stringContaining("can run off the screen") },
		]);
	});

	it("should say it can't measure letters that libass takes from a system font", async () => {
		// GIVEN word 5 fixed to a Japanese sentence, which the caption font has no letters for, and a
		// link in the hook, which it does
		const ctx = testContext();
		const ports = await seeded(ctx);
		const text = "誰も教えてくれなかったことを今日は話します誰も教えて";
		await run(captionFix.run({ post: SLUG, word: 5, text, drop: false }, ctx, MODE), ports);

		// WHEN the draft is checked alone, then with the link
		const japanese = await run(check(ctx), ports);
		await setHook(ctx, "https://example.com/walks/map");
		const withLink = await runFailure(check(ctx), ports);

		// THEN nothing is claimed about the Japanese, and the result says why
		expect(japanese.problems).toEqual([]);
		expect(japanese.skipped).toEqual([
			expect.stringMatching(/^the width of words 4–7 .*the caption font lacks 誰 も/u),
		]);
		// AND the link is still reported
		expect(reportOf(withLink).problems?.map(({ where }) => where)).toEqual(["the hook"]);
		expect(withLink.message).toContain("Not checked: the width of words 4–7");
	});

	it("should still measure a text with an emoji, which libass doesn't show", async () => {
		// GIVEN a hook with an emoji and a link wider than its box
		const ctx = testContext();
		const ports = await seeded(ctx);
		await setHook(ctx, "New 🔥 https://example.com/walks/map");

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN both are named at once, and nothing is left unmeasured
		expect(reportOf(error).problems?.map(({ what }) => what)).toEqual([
			expect.stringContaining("🔥 won't show"),
			expect.stringContaining("can run off the screen"),
		]);
		expect(error.message).not.toContain("Not checked");
	});

	it("should give a call that changes a hook too wide for its box, and keeps the script's approval", async () => {
		// GIVEN an approved script, with a link in its hook
		const ctx = testContext();
		const ports = await seeded(ctx);
		const text = "Words to read aloud.";
		const script = { post: SLUG, text, file: undefined, hook: undefined };
		await run(scriptSet.run(script, ctx, MODE), ports);
		await setHook(ctx, "Read https://example.com/walks/map today");

		// WHEN it's checked, and the first step run with a shorter hook
		const [step] = reportOf(await runFailure(check(ctx), ports)).nextSteps ?? [];
		const args = { ...script, text: undefined, ...step?.args, hook: "Read the guide today" };
		const before = await Effect.runPromise(readPost(ctx, SLUG));
		await run(scriptSet.run(args, ctx, MODE), ports);

		// THEN only the hook changed
		const after = await Effect.runPromise(readPost(ctx, SLUG));
		expect(step?.tool).toBe("script_set");
		expect(after.script).toEqual({ ...before.script, hook: "Read the guide today" });
	});

	it("should give a call for each kind of problem, and say one can stay", async () => {
		// GIVEN a link in the hook and in two captions, one over its limit, and beat 1 with nothing to show
		const ctx = testContext();
		const ports = await seeded(ctx);
		const link = "https://example.com/walks/map";
		await setHook(ctx, link);
		for (const { word, text } of [
			{ word: 1, text: link },
			{ word: 5, text: `${link}/${"w".repeat(10)}` },
		]) {
			await run(captionFix.run({ post: SLUG, word, text, drop: false }, ctx, MODE), ports);
		}
		rmSync(join(postDir(ctx, SLUG), "images/beat-01.jpg"));

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN each kind has one call, whatever it takes to repeat it, then the render
		const steps = reportOf(error).nextSteps ?? [];
		expect(steps.map(({ tool }) => tool)).toEqual([
			"script_set",
			"caption_fix",
			"caption_break",
			"image_generate",
			"draft_render",
		]);
		expect(steps[1]).toMatchObject({ args: { post: SLUG }, fill: ["word", "text"] });
		expect(steps[3]).toMatchObject({ args: { beat: "1", dryRun: true } });
		// AND a problem the user is happy with doesn't send the agent round again
		expect(steps.at(-1)?.note).toContain("can stay");
		expect(reportOf(error).fix).toContain("can stay");
	});

	it("should break a hook where its line ends, as libass does", async () => {
		// GIVEN a hook on two lines, whose words fit their box only apart
		const ctx = testContext();
		const ports = await seeded(ctx);
		const words = ["wwwwwwwwwwww", "mmmmmmmmmmmm"];
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					script: { ...(post.script as NonNullable<typeof post.script>), hook: words.join("\n") },
				}),
			),
		);

		// WHEN the draft libass draws is checked
		const { problems } = await run(check(ctx), ports);

		// THEN they aren't taken for one word that's too wide
		expect(problems).toEqual([]);
	});

	it("should measure a caption word by word, as it's drawn", async () => {
		// GIVEN word 5 fixed to three words that no-break spaces hold together, too wide as one
		const ctx = testContext();
		const ports = await seeded(ctx);
		const text = "wwwwwwww\u00a0wwwwwwww\u00a0wwwwwwww";
		await run(captionFix.run({ post: SLUG, word: 5, text, drop: false }, ctx, MODE), ports);

		// WHEN the draft is checked with each text renderer
		const withAss = await runFailure(check(ctx), ports);
		const withTakumi = await runFailure(
			check(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// THEN both name the whole of it, since neither breaks a line at a no-break space
		for (const error of [withAss, withTakumi]) {
			expect(reportOf(error).problems?.some(({ what }) => what.includes(text))).toBe(true);
		}
	});

	it("should report a word Takumi had to cut, with how to fix it", async () => {
		// GIVEN word 5 fixed to one long word with nowhere to break
		const ctx = testContext();
		const ports = await seeded(ctx);
		const word = "w".repeat(24);
		await run(captionFix.run({ post: SLUG, word: 5, text: word, drop: false }, ctx, MODE), ports);

		// WHEN the draft Takumi draws is checked
		const error = await runFailure(
			check(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// THEN the word is named, and where it could take a break is the agent's to say
		const problem = reportOf(error).problems?.find(({ what }) => what.includes(word));
		expect(problem).toMatchObject({ where: "words 4–7 (0:01.4)", unit: "px" });
		expect(problem?.what).toContain("hyphen");
	});

	it("should still check the rest, and say what it skipped, when Takumi doesn't load", async () => {
		// GIVEN beat 1 with nothing to show, and no Takumi
		const ctx = testContext();
		const ports = await seeded(ctx, fakeLayoutDrawer({ unavailable: true }));
		rmSync(join(postDir(ctx, SLUG), "images/beat-01.jpg"));

		// WHEN it's checked
		const error = await runFailure(check(ctx), ports);

		// THEN the empty beat is still reported, and the message names what wasn't measured
		expect(reportOf(error).problems).toHaveLength(1);
		expect(error.message).toContain("Not checked: text past its box");
	});
});

describe("draft render's problems", () => {
	it("should list them again for an up-to-date draft, until the user reviews it", async () => {
		// GIVEN a draft rendered with a link too wide for its caption
		const ctx = testContext();
		const ports = await seeded(ctx);
		const link = "https://example.com/walks/map";
		await run(captionFix.run({ post: SLUG, word: 5, text: link, drop: false }, ctx, MODE), ports);
		const rendering = draftRender.run({ post: SLUG, force: false }, ctx, MODE);
		const first = await run(rendering, ports);

		// WHEN it's rendered again, before the user reviews it and after
		const again = await run(rendering, ports);
		const review = {
			post: SLUG,
			decision: "approve" as const,
			note: undefined,
			beatNotes: undefined,
			animate: undefined,
			noteAt: undefined,
		};
		await run(postReview.run(review, ctx, MODE));
		const reviewed = await run(rendering, ports);

		// THEN the agent still hears of them before the review, and never after it
		expect([again.skipped, reviewed.skipped]).toEqual([true, true]);
		expect(first.problems?.length).toBeGreaterThan(0);
		expect(again.problems).toEqual(first.problems);
		expect(again.nextSteps[0]?.tool).toBe("draft_check");
		expect(reviewed).not.toHaveProperty("problems");
		expect(reviewed.nextSteps.some(({ tool }) => tool === "draft_check")).toBe(false);
	});

	it("should render a draft with a caption over its limits, and list it", async () => {
		// GIVEN word 5 fixed to 40 characters, on a draft waiting for review
		const ctx = testContext();
		const ports = await seeded(ctx);
		await run(
			captionFix.run({ post: SLUG, word: 5, text: "x".repeat(40), drop: false }, ctx, MODE),
			ports,
		);

		// WHEN the draft is rendered
		const result = await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);

		// THEN it renders, listing the caption over its limit
		expect(result.skipped).toBe(false);
		expect(result.problems?.[0]?.where).toBe("words 4–7 (0:01.4)");
		// AND the agent looks into it before the user is asked to review
		expect(result.nextSteps[0]).toMatchObject({ by: "agent", tool: "draft_check" });
		expect(result.nextSteps.some(({ by }) => by === "user")).toBe(true);
	});

	it("should say what it couldn't measure without Takumi", async () => {
		// GIVEN a sound draft, and no Takumi to measure its text
		const ctx = testContext();
		const ports = await seeded(ctx, fakeLayoutDrawer({ unavailable: true }));

		// WHEN it's rendered
		const result = await run(draftRender.run({ post: SLUG, force: true }, ctx, MODE), ports);

		// THEN the result says so, not only the log, which an agent over MCP never sees
		expect(result.notChecked).toEqual([expect.stringContaining("text past its box")]);
		expect(result).not.toHaveProperty("problems");
	});
});

describe("a draft from before the look", () => {
	it("should be out of date once a caption edit applies, since its hash can't see edits", async () => {
		// GIVEN a pre-look draft whose own inputs match
		const ctx = testContext();
		await seeded(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: {
						...Struct.omit(post.draft as NonNullable<typeof post.draft>, ["look"]),
						inputHash: legacyDraftInputHash(ctx, post),
					},
				}),
			),
		);
		const before = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN a caption is fixed
		await run(captionFix.run({ post: SLUG, word: 1, text: "x", drop: false }, ctx, MODE));
		const after = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN the draft matched before and no longer does
		expect(ownInputsMatch(ctx, before, 1, NO_HINTS)).toBe(true);
		expect(ownInputsMatch(ctx, after, 1, NO_HINTS)).toBe(false);
	});
});

describe("a cropped photo on a draft from before the look", () => {
	it("should put the draft out of date, since its hash can't see crops", async () => {
		// GIVEN a pre-look draft whose own inputs match
		const ctx = testContext();
		await seeded(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: {
						...Struct.omit(post.draft as NonNullable<typeof post.draft>, ["look"]),
						inputHash: legacyDraftInputHash(ctx, post),
					},
				}),
			),
		);
		const before = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN one of its pictures gets a crop
		const after = mapBeats(before, (beat) =>
			beat.index === 1 && beat.image !== undefined
				? { ...beat, image: { ...beat.image, focus: { x: 0, y: 0.5 } } }
				: beat,
		);

		// THEN the draft matched before and no longer does
		expect(ownInputsMatch(ctx, before, 1, NO_HINTS)).toBe(true);
		expect(ownInputsMatch(ctx, after, 1, NO_HINTS)).toBe(false);
	});
});

describe("draft check, against the platforms' limits", () => {
	it("should pass a 200-second draft, with its length as a warning, never a problem", async () => {
		// GIVEN a draft with nothing wrong, over 200 s of audio
		const ctx = testContext();
		await seedWithTranscript(ctx, SLUG, lastingAudio(withDraft(), 200), steadyWords(12));

		// WHEN it's checked
		const result = await run(check(ctx), fakePorts({ layoutDrawer: fakeLayoutDrawer() }));

		// THEN it passes, exiting 0, and warns for YouTube and Instagram
		expect(result.problems).toEqual([]);
		expect(result.lengthWarnings?.map((warning) => warning.platform)).toEqual([
			"instagram",
			"youtube",
		]);
		expect(draftCheck.render?.(result)).toContain("Warning: Instagram");
	});
});
