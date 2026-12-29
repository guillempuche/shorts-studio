import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isScriptApproved, stageOf } from "@shorts-studio/domain/post";
import { takeLock } from "@shorts-studio/kernel";
import { Effect, Exit, Fiber } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { AttemptHistory } from "../manifest/ports.ts";
import { captionFix } from "../operations/caption.ts";
import { postReview } from "../operations/post-review.ts";
import { postShow } from "../operations/post-show.ts";
import { scriptApprove } from "../operations/script.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { seedCharacter } from "../test/characters.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { approveAsIs, readyForImages, seedPost, withDraft } from "../test/posts.ts";
import { enrolledKey, signedBy } from "../test/signed.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { applyBatch } from "./apply.ts";
import { mintPageDecider } from "./decider.ts";
import { readEvents } from "./events.ts";
import { scriptVersionOf } from "./inbox.ts";
import type { SignedBatch } from "./signature.ts";

const SLUG = "2026-12-11-page";
const OTHER = "2026-12-11-other";
const MODE = { dryRun: false, confirmed: true } as const;

/** A post with a script and two prompted beats, waiting for the user's approval. */
const scriptWaiting = (ctx: Context, slug = SLUG) =>
	seedPost(ctx, slug, {
		script: { file: "script.md", hash: "s" },
		beats: {
			inputHash: "b",
			items: [
				{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
				{ index: 1, start: 2, end: 4, text: "two", prompt: "a blue sky" },
			],
		},
	});

const postOf = (ctx: Context, slug = SLUG) => Effect.runPromise(readPost(ctx, slug));

const apply = (ctx: Context, signed: SignedBatch, served = [SLUG, OTHER]) =>
	run(applyBatch(ctx, signed, served));

describe("applyBatch", () => {
	it("should approve a script as script approve does, recording the page and the passkey", async () => {
		// GIVEN two posts waiting for approval: one approved in the terminal, one on the page
		const ctx = testContext();
		await scriptWaiting(ctx);
		await scriptWaiting(ctx, OTHER);
		await run(scriptApprove.run({ post: OTHER }, ctx, MODE));
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const signed = await signedBy(ctx, {
			items: [{ kind: "approve-script", post: SLUG, version }],
		});

		// WHEN the page records the signed approval
		const applied = await apply(ctx, signed);

		// THEN the script is approved exactly as from the terminal, but from the page
		const page = (await postOf(ctx)).script;
		const terminal = (await postOf(ctx, OTHER)).script;
		expect(page?.approvedPrompts).toEqual(terminal?.approvedPrompts);
		expect(page?.approvedHash).toBe(terminal?.approvedHash);
		expect(terminal?.approvedVia).toBe("terminal");
		expect(page).toMatchObject({
			approvedVia: "page",
			approvedPasskey: signed.passkey,
			approvedBatch: signed.id,
		});
		// AND the receipt and the events file say so
		expect(applied.recorded).toEqual([{ post: SLUG, what: "script approved" }]);
		const events = await Effect.runPromise(readEvents(ctx));
		expect(events).toMatchObject([{ seq: 1, batch: signed.id, posts: [SLUG] }]);
	});

	it("should record nothing from a batch that wasn't verified", async () => {
		// GIVEN a batch that looks signed but never went through the verification
		const ctx = testContext();
		await scriptWaiting(ctx);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const forged: SignedBatch = {
			batch: { items: [{ kind: "approve-script", post: SLUG, version }] },
			passkey: "made-up",
			id: "made-up",
		};

		// WHEN it's applied
		const error = await runFailure(applyBatch(ctx, forged, [SLUG]));

		// THEN nothing is approved
		expect(error.code).toBe("needs-approval");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should refuse a decider that wasn't minted, or was minted for another command", async () => {
		// GIVEN a context carrying a hand-made decider, and one minted for another post
		const ctx = testContext({ interactive: false });
		await scriptWaiting(ctx);
		const lookalike = {
			...ctx,
			decider: {
				...mintPageDecider({
					passkey: "p",
					batch: "b",
					command: "script approve",
					post: SLUG,
					notes: new Set(),
				}),
			},
		};
		const elsewhere = {
			...ctx,
			decider: mintPageDecider({
				passkey: "p",
				batch: "b",
				command: "script approve",
				post: OTHER,
				notes: new Set(),
			}),
		};

		// WHEN either runs script approve
		const copied = await runFailure(scriptApprove.run({ post: SLUG }, lookalike, MODE));
		const misused = await runFailure(scriptApprove.run({ post: SLUG }, elsewhere, MODE));

		// THEN both are refused, and the script stays unapproved
		expect(copied.code).toBe("needs-approval");
		expect(misused.code).toBe("needs-approval");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should record nothing when a draft was rendered again after the page showed it", async () => {
		// GIVEN the page showed draft d1 and an unapproved script; the agent then rendered d2
		const ctx = testContext();
		await seedPost(ctx, SLUG, { ...withDraft("d1") });
		await updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed({ ...post, script: { file: "script.md", hash: "s2" } }),
		).pipe(Effect.runPromise);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: { ...(post.draft as NonNullable<typeof post.draft>), hash: "d2" },
				}),
			),
		);
		const signed = await signedBy(ctx, {
			items: [
				{ kind: "approve-script", post: SLUG, version },
				{ kind: "review-draft", post: SLUG, version: "d1", decision: "approve", notes: [] },
			],
		});

		// WHEN the batch arrives
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN it's refused as stale, naming the change, and neither item was recorded
		expect(error.code).toBe("stale");
		expect(error.message).toContain("its draft was rendered again");
		const post = await postOf(ctx);
		expect(post.review).toBeUndefined();
		expect(post.script?.approvedHash).toBeUndefined();
	});

	it("should record nothing on either post when one of two changed", async () => {
		// GIVEN two scripts shown, and the second edited by the agent since
		const ctx = testContext();
		await scriptWaiting(ctx);
		await scriptWaiting(ctx, OTHER);
		const first = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const second = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx, OTHER)));
		await Effect.runPromise(
			updatePost(ctx, OTHER, "test", (post) =>
				Effect.succeed({ ...post, script: { file: "script.md", hash: "s-new" } }),
			),
		);
		const signed = await signedBy(ctx, {
			items: [
				{ kind: "approve-script", post: SLUG, version: first },
				{ kind: "approve-script", post: OTHER, version: second },
			],
		});

		// WHEN the batch arrives
		const error = await runFailure(applyBatch(ctx, signed, [SLUG, OTHER]));

		// THEN neither script is approved
		expect(error.code).toBe("stale");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		expect(isScriptApproved(await postOf(ctx, OTHER))).toBe(false);
	});

	it("should refuse a batch that judges one attempt twice", async () => {
		// GIVEN a batch picking and rejecting the same attempt
		const ctx = testContext();
		await scriptWaiting(ctx);
		const signed = await signedBy(ctx, {
			items: [
				{
					kind: "judge-attempt",
					post: SLUG,
					version: "none",
					attempt: "0123456789ab",
					verdict: "pick",
				},
				{
					kind: "judge-attempt",
					post: SLUG,
					version: "none",
					attempt: "0123456789ab",
					verdict: "reject",
				},
			],
		});

		// WHEN it's applied
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN it's refused before anything is looked at
		expect(error.code).toBe("usage");
		expect(error.message).toContain("twice");
	});

	it("should refuse a post the page doesn't serve", async () => {
		// GIVEN a batch on a post outside the page's selection
		const ctx = testContext();
		await scriptWaiting(ctx, OTHER);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx, OTHER)));
		const signed = await signedBy(ctx, {
			items: [{ kind: "approve-script", post: OTHER, version }],
		});

		// WHEN it's applied on a page serving only the first post
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN nothing is recorded
		expect(error.code).toBe("usage");
		expect(isScriptApproved(await postOf(ctx, OTHER))).toBe(false);
	});

	it("should keep an approved script approved after a signed prompt edit, with its image out of date", async () => {
		// GIVEN an approved script
		const ctx = testContext();
		await scriptWaiting(ctx);
		await approveAsIs(ctx, SLUG);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const signed = await signedBy(ctx, {
			items: [{ kind: "edit-prompt", post: SLUG, version, beat: 1, prompt: "a green field" }],
		});

		// WHEN the user rewrites beat 1's prompt on the page
		await apply(ctx, signed);

		// THEN the beat has the new prompt, the script is still approved, and the edit is recorded
		const post = await postOf(ctx);
		expect(post.beats?.items[1]?.prompt).toBe("a green field");
		expect(isScriptApproved(post)).toBe(true);
		expect(post.pageEdits).toMatchObject([
			{ what: "prompt", beat: 1, passkey: signed.passkey, batch: signed.id },
		]);
	});

	it("should take in only the waiting notes the summary listed", async () => {
		// GIVEN a draft with two waiting notes, and a batch that listed only the first
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			...withDraft("d1"),
			waitingNotes: {
				draft: [
					{
						id: "n1",
						at: "2026-12-11T09:00:00Z",
						frame: 0,
						beat: 0,
						draftHash: "d1",
						text: "too dark",
					},
					{
						id: "n2",
						at: "2026-12-11T09:01:00Z",
						frame: 30,
						beat: 0,
						draftHash: "d1",
						text: "written later",
					},
				],
			},
		});
		const signed = await signedBy(ctx, {
			items: [{ kind: "review-draft", post: SLUG, version: "d1", decision: "fix", notes: ["n1"] }],
		});

		// WHEN the review is applied
		await apply(ctx, signed);

		// THEN the review takes in n1, from the page, and n2 still waits
		const post = await postOf(ctx);
		expect(stageOf(post)).toBe("needs-fix");
		expect(post.review).toMatchObject({ decision: "fix", via: "page", passkey: signed.passkey });
		expect(post.review?.notes?.map((n) => n.text)).toEqual(["too dark"]);
		expect(post.waitingNotes?.draft?.map((n) => n.id)).toEqual(["n2"]);
	});
});

describe("decisions from the page, as the rest of shorts-studio sees them", () => {
	it("should let post show say which decision came from the terminal and which from the page", async () => {
		// GIVEN a script approved in the terminal, then its draft reviewed on the page
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft("d1"));
		await updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed({ ...post, script: { file: "script.md", hash: "s" } }),
		).pipe(Effect.runPromise);
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE));
		const signed = await signedBy(ctx, {
			items: [{ kind: "review-draft", post: SLUG, version: "d1", decision: "approve", notes: [] }],
		});
		await apply(ctx, signed);

		// WHEN post show describes the post
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));
		const text = postShow.render?.(shown) ?? "";

		// THEN the approval is from the terminal and the review from the page
		expect(text).toContain("script: approved (in the terminal)");
		expect(text).toMatch(/review: approve, .* \(on the review page\)/u);
	});

	it("should let a signed caption edit reopen an approved draft, while an agent's edit is refused", async () => {
		// GIVEN a draft the user approved, with its transcript
		const ctx = testContext();
		await seedWithTranscript(ctx, SLUG, withDraft("d1"), steadyWords(6));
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

		// WHEN the agent edits a caption word, and then the user does on the page
		const agent = await runFailure(
			captionFix.run(
				{ post: SLUG, word: 1, text: "Fixed", drop: false },
				{ ...ctx, interactive: false },
				MODE,
			),
		);
		const signed = await signedBy(ctx, {
			items: [{ kind: "edit-caption", post: SLUG, version: "d1", word: 1, text: "Fixed" }],
		});
		await apply(ctx, signed);

		// THEN the agent's edit is refused, and the user's is saved and takes the approval back
		expect(agent.code).toBe("conflict");
		const post = await postOf(ctx);
		expect(post.captionEdits).toBeDefined();
		expect(post.review).toBeUndefined();
		expect(post.pageEdits).toMatchObject([{ what: "captions", passkey: signed.passkey }]);
	});
});

describe("the needs-approval fix", () => {
	it("should name the review page only once a passkey is enrolled", async () => {
		// GIVEN an agent's shell, first with no passkey enrolled, then with one
		const ctx = testContext({ agentShell: "CLAUDECODE" });
		await scriptWaiting(ctx);
		const before = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));
		await enrolledKey(ctx);

		// WHEN script approve runs again
		const after = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN only the second fix names the review page
		expect(before.fix).not.toContain("review serve");
		expect(after.fix).toContain("review serve");
		expect(after.code).toBe("needs-approval");
	});
});

describe("a batch that can't be recorded whole", () => {
	/** SLUG's beat 0 names "maria", who has `pictures` pictures. */
	const withCharacter = async (ctx: Context, pictures: number) => {
		await scriptWaiting(ctx);
		await updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed(
				post.beats === undefined
					? post
					: {
							...post,
							beats: {
								...post.beats,
								items: post.beats.items.map((b) =>
									b.index === 0 ? { ...b, characters: ["maria"] } : b,
								),
							},
						},
			),
		).pipe(Effect.runPromise);
		if (pictures > 0)
			seedCharacter(ctx, "maria", ...Array.from({ length: pictures }, (_, i) => `p${i}`));
	};

	it("should put back an edit that ran when a later item fails", async () => {
		// GIVEN a beat naming a character with no pictures, so the script can't be approved
		const ctx = testContext();
		await withCharacter(ctx, 0);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const signed = await signedBy(ctx, {
			items: [
				{ kind: "edit-prompt", post: SLUG, version, beat: 1, prompt: "a green field" },
				{ kind: "approve-script", post: SLUG, version },
			],
		});

		// WHEN the batch runs: the prompt edit first, then the approval, which fails
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN nothing of it stays: the prompt is the old one, and no edit is noted
		expect(error.code).toBe("usage");
		const post = await postOf(ctx);
		expect(post.beats?.items[1]?.prompt).toBe("a blue sky");
		expect(post.pageEdits).toBeUndefined();
		expect(await Effect.runPromise(readEvents(ctx))).toEqual([]);
	});

	it("should put the post back when the submission's event can't be recorded", async () => {
		// GIVEN a script waiting for approval, and an events file with a broken line
		const ctx = testContext();
		await scriptWaiting(ctx);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const signed = await signedBy(ctx, {
			items: [{ kind: "approve-script", post: SLUG, version }],
		});
		writeFileSync(join(ctx.paths.data, "review", "events.jsonl"), "not json\n{}\n");

		// WHEN the page records the approval
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN the script still waits, so "nothing was recorded" is true, and the fix says to try again
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		expect(error.fix).toContain("confirm again");
	});

	it("should finish a batch, its event too, when it's interrupted after its first write", async () => {
		// GIVEN another command holding the events file. The batch asks when its holder started only
		// once it has written the post and waits for that file
		const waiting = Promise.withResolvers<void>();
		const ctx = testContext({
			processStartedAt: async () => {
				waiting.resolve();
				return undefined;
			},
		});
		// AND a signed approval
		await scriptWaiting(ctx);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		const signed = await signedBy(ctx, {
			items: [{ kind: "approve-script", post: SLUG, version }],
		});
		const lock = await Effect.runPromise(
			takeLock(join(ctx.paths.data, "review", "events.lock"), "test"),
		);

		// WHEN it's interrupted between the post and the event, and only then the file is let go
		const exit = await run(
			Effect.gen(function* () {
				const fiber = yield* Effect.forkChild(applyBatch(ctx, signed, [SLUG]));
				yield* Effect.promise(() => waiting.promise);
				fiber.interruptUnsafe();
				lock.release();
				return yield* Fiber.await(fiber);
			}),
		);

		// THEN the caller was interrupted, with the approval and its event both recorded
		expect(Exit.hasInterrupts(exit)).toBe(true);
		expect((await postOf(ctx)).script?.approvedVia).toBe("page");
		expect(await Effect.runPromise(readEvents(ctx))).toMatchObject([{ seq: 1, posts: [SLUG] }]);
	});

	it("should refuse an approval once a character got a picture the page didn't show", async () => {
		// GIVEN the page showed maria's two pictures, and the agent then added a third
		const ctx = testContext();
		await withCharacter(ctx, 2);
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx)));
		seedCharacter(ctx, "maria", "p2");
		const signed = await signedBy(ctx, {
			items: [{ kind: "approve-script", post: SLUG, version }],
		});

		// WHEN the approval arrives
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN it's stale, and nothing is approved
		expect(error.code).toBe("stale");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should refuse to judge a clip, which the page never offers", async () => {
		// GIVEN a clip made for beat 0
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const clip = {
			type: "attempt" as const,
			id: "0123456789ab",
			at: "2026-12-11T09:00:00Z",
			job: "clip" as const,
			beat: 0,
			source: "imported" as const,
			provider: "test",
			model: "test",
			file: "clips/beat-00.mp4",
			hash: "h",
			inputHash: "i",
		};
		await run(AttemptHistory.use((history) => history.append(postDir(ctx, SLUG), [clip])));
		const signed = await signedBy(ctx, {
			items: [
				{ kind: "judge-attempt", post: SLUG, version: "none", attempt: clip.id, verdict: "pick" },
			],
		});

		// WHEN the batch runs
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN it's refused before the pick, which could wait for a render
		expect(error.message).toContain("no image attempt");
	});

	it("should refuse two picks on one beat", async () => {
		// GIVEN two attempts made for beat 0
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const lines = [0, 1].map((n) => ({
			type: "attempt" as const,
			id: `00000000000${n}`,
			at: "2026-12-11T09:00:00Z",
			job: "image" as const,
			beat: 0,
			source: "imported" as const,
			provider: "test",
			model: "test",
			file: `images/beat-00-${n}.png`,
			hash: `h${n}`,
			inputHash: `i${n}`,
		}));
		await run(AttemptHistory.use((history) => history.append(postDir(ctx, SLUG), lines)));
		const signed = await signedBy(ctx, {
			items: lines.map((line) => ({
				kind: "judge-attempt" as const,
				post: SLUG,
				version: "none",
				attempt: line.id,
				verdict: "pick" as const,
			})),
		});

		// WHEN both picks arrive
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]));

		// THEN the batch is refused
		expect(error.code).toBe("usage");
		expect(error.message).toContain("two attempts");
	});
});
