import { rmSync } from "node:fs";
import { join } from "node:path";
import { reportOf } from "@shorts-studio/domain/errors";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { NO_HINTS } from "../draft-hints.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { legacyDraftInputHash, ownInputsMatch } from "../render/freshness.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { lastingAudio, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { captionFix } from "./caption.ts";
import { draftRender } from "./draft.ts";
import { draftCheck } from "./draft-check.ts";

const SLUG = "2026-11-04-check";
const MODE = { dryRun: false, confirmed: true } as const;

/** A draft waiting for review over twelve steady words, and a drawer that measures. */
const seeded = async (ctx: Context, drawer = fakeLayoutDrawer()) => {
	await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(12));
	return fakePorts({ layoutDrawer: drawer });
};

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
