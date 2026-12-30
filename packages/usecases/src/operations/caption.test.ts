import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@shorts-studio/manifest";
import { postDir, readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { NO_HINTS } from "../draft-hints.ts";
import { draftInputHash } from "../render/freshness.ts";
import { run, runFailure } from "../test/fakes.ts";
import { seedUpToDate, withDraft } from "../test/posts.ts";
import { seedWithTranscript, steadyWords, writeTranscript } from "../test/transcript.ts";
import { captionBreak, captionFix } from "./caption.ts";
import { postReview } from "./post-review.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-11-04-captions";
const MODE = { dryRun: false, confirmed: true } as const;

/** A draft waiting for review, over twelve steady words: captions [0–3][4–7][8–11]. */
const seeded = async (ctx: Context) => {
	await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(12));
};

const fix = (ctx: Context, word: number, change: { text?: string; drop?: boolean }) =>
	captionFix.run({ post: SLUG, word, text: change.text, drop: change.drop ?? false }, ctx, MODE);

const breakAfter = (ctx: Context, afterWord: number, join = false) =>
	captionBreak.run({ post: SLUG, afterWord, join }, ctx, MODE);

const post = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

describe("caption fix", () => {
	it("should fix a word's spelling and name its caption by its words and start", async () => {
		// GIVEN a draft waiting for review
		const ctx = testContext();
		await seeded(ctx);

		// WHEN word 5 is spelt Cristina
		const result = await run(fix(ctx, 5, { text: "Cristina" }));

		// THEN its caption shows the new spelling, named by its words
		expect(result.caption).toEqual({ where: "words 4–7 (0:01.4)", text: "w4 Cristina w6 w7" });
		// AND the fix is stored apart from the transcript, keyed to it
		expect((await post(ctx)).captionEdits?.words).toEqual([
			{ word: 5, from: "w5", text: "Cristina" },
		]);
	});

	it("should change the draft's own inputs, so it renders again", async () => {
		// GIVEN a draft waiting for review
		const ctx = testContext();
		await seeded(ctx);
		const before = draftInputHash(await post(ctx), 1, NO_HINTS);

		// WHEN a word is dropped
		await run(fix(ctx, 7, { drop: true }));

		// THEN the draft's input hash changes
		expect(draftInputHash(await post(ctx), 1, NO_HINTS)).not.toBe(before);
	});

	it("should leave no edits, and the same hash, once a fix is set back", async () => {
		// GIVEN a fix on word 2
		const ctx = testContext();
		await seeded(ctx);
		const before = draftInputHash(await post(ctx), 1, NO_HINTS);
		await run(fix(ctx, 2, { text: "two" }));

		// WHEN word 2 is set back to its own text
		await run(fix(ctx, 2, { text: "w2" }));

		// THEN post.json holds no edits and the hash is as before
		expect((await post(ctx)).captionEdits).toBeUndefined();
		expect(draftInputHash(await post(ctx), 1, NO_HINTS)).toBe(before);
	});

	it("should refuse empty text, text captions can't show, and a word past the transcript", async () => {
		// GIVEN a draft waiting for review
		const ctx = testContext();
		await seeded(ctx);

		// WHEN each wrong fix is asked for
		const refusals = await Promise.all([
			runFailure(fix(ctx, 1, { text: "  " })),
			runFailure(fix(ctx, 1, { text: "a{b}" })),
			runFailure(fix(ctx, 1, { text: "a\u202Eb" })),
			runFailure(fix(ctx, 1, { text: "x".repeat(43) })),
			runFailure(fix(ctx, 12, { text: "x" })),
			runFailure(fix(ctx, 1, {})),
		]);

		// THEN each is a usage error, and the last but one names the words there are
		for (const error of refusals) expect(error.code).toBe("usage");
		expect(refusals[4]?.message).toContain("numbered 0 to 11");
	});

	it("should refuse once the user approved the draft, saying how they reopen it", async () => {
		// GIVEN a draft the user approved
		const ctx = testContext();
		await seeded(ctx);
		await run(
			postReview.run(
				{
					post: SLUG,
					decision: "approve",
					note: undefined,
					beatNotes: undefined,
					animate: undefined,
					noteAt: undefined,
				},
				ctx,
				MODE,
			),
		);

		// WHEN the agent fixes a word
		const error = await runFailure(fix(ctx, 1, { text: "x" }));

		// THEN it's refused, and the user is the one to reopen it
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("post review --post 2026-11-04-captions --decision fix");
	});

	it("should go on after the user asked for fixes", async () => {
		// GIVEN a draft the user asked fixes for
		const ctx = testContext();
		await seeded(ctx);
		await run(
			postReview.run(
				{
					post: SLUG,
					decision: "fix",
					note: "Cristina",
					beatNotes: undefined,
					animate: undefined,
					noteAt: undefined,
				},
				ctx,
				MODE,
			),
		);

		// WHEN the agent fixes the word
		const result = await run(fix(ctx, 1, { text: "Cristina" }));

		// THEN the fix is made
		expect(result.caption?.text).toBe("w0 Cristina w2 w3");
	});

	it("should start a new set, and say so, when the old edits were made on another transcript", async () => {
		// GIVEN a fix, then a new transcript
		const ctx = testContext();
		await seeded(ctx);
		await run(fix(ctx, 1, { text: "old" }));
		await writeTranscript(
			ctx,
			SLUG,
			steadyWords(12, (i) => `n${i}`),
		);

		// WHEN post show runs, then another fix
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));
		const result = await run(fix(ctx, 3, { text: "new" }));

		// THEN post show counts the edit that no longer applies
		expect(shown.staleCaptionEdits).toBe(1);
		// AND the new fix drops it, saying so, and keeps only itself
		expect(result.droppedEdits).toBe(1);
		expect((await post(ctx)).captionEdits?.words).toEqual([{ word: 3, from: "n3", text: "new" }]);
	});

	it("should never apply edits to a transcript whose bytes changed under the same record", async () => {
		// GIVEN a fix on word 1, then transcript.json replaced while post.json kept the old hash
		const ctx = testContext();
		await seeded(ctx);
		await run(fix(ctx, 1, { text: "fixed" }));
		const recorded = (await post(ctx)).transcript?.hash;
		writeFileSync(
			join(postDir(ctx, SLUG), "transcript.json"),
			JSON.stringify({ language: "en", text: "", words: steadyWords(12, (i) => `n${i}`) }),
		);

		// WHEN the next fix is made
		const result = await run(fix(ctx, 3, { text: "x" }));

		// THEN post.json still names the old hash, and the old fix wasn't applied to new words
		expect((await post(ctx)).transcript?.hash).toBe(recorded);
		expect(result.caption?.text).toBe("n0 n1 n2 x");
	});
});

describe("caption break", () => {
	it("should split a full caption after the word named", async () => {
		// GIVEN captions [0–3][4–7][8–11]
		const ctx = testContext();
		await seeded(ctx);

		// WHEN a caption ends after word 1
		const result = await run(breakAfter(ctx, 1));

		// THEN the first caption is split in two, each named
		expect(result.changed).toBe(true);
		expect(result.captions).toEqual([
			{ where: "words 0–1 (0:00.0)", text: "w0 w1" },
			{ where: "words 2–3 (0:00.7)", text: "w2 w3" },
		]);
	});

	it("should move a break as a join then a split, naming the caption over its limits between", async () => {
		// GIVEN captions of four words each
		const ctx = testContext();
		await seeded(ctx);

		// WHEN the break after word 3 is taken away, then put after word 5
		const joined = await run(breakAfter(ctx, 3, true));
		const moved = await run(breakAfter(ctx, 5));

		// THEN the join names the eight-word caption it left over the limit
		expect(joined.problems).toEqual([
			{ where: "words 0–7 (0:00.0)", what: "too many words", amount: 4, unit: "words" },
		]);
		// AND the split leaves [0–5][6–7], still over by two words, which it names too
		expect(moved.captions.map((c) => c.where)).toEqual([
			"words 0–5 (0:00.0)",
			"words 6–7 (0:02.1)",
		]);
		expect(moved.problems?.[0]?.amount).toBe(2);
	});

	it("should refuse a break after the transcript's last word, naming it", async () => {
		// GIVEN twelve words
		const ctx = testContext();
		await seeded(ctx);

		// WHEN a break goes after word 11
		const error = await runFailure(breakAfter(ctx, 11));

		// THEN it's refused as the last word, not as a word that isn't there
		expect(error.code).toBe("usage");
		expect(error.message).toContain("Word 11 is the transcript's last");
	});

	it("should join a caption whose last word was dropped with the next", async () => {
		// GIVEN [w0 w1 w2 w3][w4 w5 w6 w7], with word 3 dropped
		const ctx = testContext();
		await seeded(ctx);
		await run(fix(ctx, 3, { drop: true }));

		// WHEN the break after word 2, the last word shown, is taken away
		const result = await run(breakAfter(ctx, 2, true));

		// THEN the two captions are one, without the dropped word
		expect(result.captions).toEqual([
			{ where: "words 0–7 (0:00.0)", text: "w0 w1 w2 w4 w5 w6 w7" },
		]);
	});

	it("should say a split where a caption already ends changes nothing", async () => {
		// GIVEN captions [0–3][4–7]
		const ctx = testContext();
		await seeded(ctx);

		// WHEN a caption ends after word 3
		const result = await run(breakAfter(ctx, 3));

		// THEN nothing changes
		expect(result.changed).toBe(false);
	});

	it("should refuse a join where no caption ends, naming the caption holding the word", async () => {
		// GIVEN captions [0–3][4–7]
		const ctx = testContext();
		await seeded(ctx);

		// WHEN the break after word 2 is taken away
		const error = await runFailure(breakAfter(ctx, 2, true));

		// THEN it's refused, naming words 0–3
		expect(error.code).toBe("usage");
		expect(error.message).toContain("it's in words 0–3");
	});

	it("should refuse a music post, which has no words", async () => {
		// GIVEN a music post
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			audio: {
				...(withDraft().audio as NonNullable<ReturnType<typeof withDraft>["audio"]>),
				kind: "music",
			},
		});

		// WHEN a break is asked for
		const error = await runFailure(breakAfter(ctx, 1));

		// THEN it's refused: music has no captions
		expect(error.code).toBe("usage");
		expect(error.message).toContain("it's music");
	});
});
