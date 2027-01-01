import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hashOf, takeLock } from "@shorts-studio/kernel";
import type { AttemptLine, Context } from "@shorts-studio/manifest";
import {
	AttemptHistory,
	isScriptApproved,
	mintPageDecider,
	type Post,
	postDir,
	readPost,
	stageOf,
	updatePost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import type { BatchItem } from "@shorts-studio/review-contract";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { describe, expect, it } from "vitest";
import { captionFix } from "../operations/caption.ts";
import { postReview } from "../operations/post-review.ts";
import { postShow } from "../operations/post-show.ts";
import { scriptApprove, scriptVersionOf } from "../operations/script.ts";
import { fakeBrands } from "../test/brands.ts";
import { seedCharacter } from "../test/characters.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import {
	approveAsIs,
	placeDraft,
	readyForImages,
	SAVED_SCRIPT,
	seedPost,
	withDraft,
} from "../test/posts.ts";
import { enrolledKey, macThatSays, passkeysFileOf, signedBy } from "../test/signed.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { applyBatch, recordOnComputer } from "./apply.ts";
import { readEvents } from "./events.ts";
import { beatImageVersionOf, readInbox } from "./inbox.ts";
import { COMPUTER, makeNonces, type SignedBatch } from "./signature.ts";

const SLUG = "2026-12-11-page";
const OTHER = "2026-12-11-other";
const MODE = { dryRun: false, confirmed: true } as const;

/** A post with a script and two prompted beats, waiting for the user's approval. */
const scriptWaiting = (ctx: Context, slug = SLUG) =>
	seedPost(ctx, slug, {
		script: SAVED_SCRIPT,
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
		const { draft } = await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(6));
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
			items: [
				{ kind: "edit-caption", post: SLUG, version: draft?.hash ?? "", word: 1, text: "Fixed" },
			],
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

describe("a draft reviewed on the page", () => {
	/** SLUG's draft with its video in place, and a batch that approves OTHER's script and that draft. */
	const bothApproved = async (ctx: Context) => {
		await scriptWaiting(ctx, OTHER);
		await seedPost(ctx, SLUG, withDraft());
		const { draft } = await placeDraft(ctx, SLUG, "the video they saw");
		const hash = draft?.hash ?? "";
		const version = await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx, OTHER)));
		const signed = await signedBy(ctx, {
			items: [
				{ kind: "approve-script", post: OTHER, version },
				{ kind: "review-draft", post: SLUG, version: hash, decision: "approve", notes: [] },
			],
		});
		return { hash, signed };
	};

	it("should approve the video the page showed", async () => {
		// GIVEN a draft whose video is the one recorded
		const ctx = testContext();
		const { hash, signed } = await bothApproved(ctx);

		// WHEN the batch arrives
		await apply(ctx, signed);

		// THEN the approval names that video
		expect((await postOf(ctx)).review).toMatchObject({
			decision: "approve",
			draftHash: hash,
			via: "page",
		});
	});

	it("should record nothing of the batch while a render's video is in place but not recorded", async () => {
		// GIVEN a render that has replaced the video since the page showed it, and is still to record it
		const ctx = testContext();
		const { signed } = await bothApproved(ctx);
		writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), "a new video");

		// WHEN the batch arrives
		const error = await runFailure(applyBatch(ctx, signed, [SLUG, OTHER]));

		// THEN neither the draft nor the other post's script is approved
		expect(error.code).toBe("stale");
		expect((await postOf(ctx)).review).toBeUndefined();
		expect(isScriptApproved(await postOf(ctx, OTHER))).toBe(false);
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

describe("recordOnComputer", () => {
	/** What the page sends once the user presses the button: the batch under a fresh nonce. */
	const pressed = async (ctx: Context, items: ReadonlyArray<BatchItem>) => {
		const nonces = await Effect.runPromise(makeNonces(ctx));
		const nonce = await Effect.runPromise(nonces.issue);
		const request = { nonce, batch: JSON.stringify({ items }) };
		return recordOnComputer(ctx, nonces, request, [SLUG, OTHER]);
	};
	const approval = async (ctx: Context, slug = SLUG) =>
		({
			kind: "approve-script",
			post: slug,
			version: await Effect.runPromise(scriptVersionOf(ctx, await postOf(ctx, slug))),
		}) as const;

	it("should record what the Mac's owner said yes to, as confirmed by the computer", async () => {
		// GIVEN a Mac with no passkey, and a script waiting
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);

		// WHEN the user ticks it, presses the button and touches the sensor
		const applied = await run(await pressed(ctx, [await approval(ctx)]));

		// THEN it was asked once, in words that name the approval, and is recorded so
		expect(mac.asked).toEqual([`record your approval of the script of “${SLUG}”`]);
		expect(applied.recorded).toEqual([{ post: SLUG, what: "script approved" }]);
		expect((await postOf(ctx)).script).toMatchObject({
			approvedVia: "page",
			approvedPasskey: COMPUTER,
			approvedBatch: applied.batch,
		});
		expect(await Effect.runPromise(readEvents(ctx))).toMatchObject([{ passkey: COMPUTER }]);
	});

	it.each([
		[{ answer: "no" }, "needs-approval", "Your choices are still here"],
		[{ answer: "clash" }, "conflict", "press the button again in ten seconds"],
		[{ answer: "wait", seconds: 42 }, "conflict", "42 seconds. Your choices are still here"],
		[
			{ answer: "unavailable", reason: "no-password" },
			"needs-approval",
			"Set one in System Settings",
		],
	] as const)("should record nothing after %j, and ask nothing else", async (answer, code, why) => {
		// GIVEN a Mac that answers so, and a terminal where a typed yes would be given
		const mac = macThatSays(answer);
		let typed = 0;
		const ctx = testContext({
			ownerPrompt: mac.ownerPrompt,
			confirmDecision: () =>
				Effect.promise(async () => {
					typed += 1;
					return "yes" as const;
				}),
		});
		await scriptWaiting(ctx);

		// WHEN the batch is sent
		const error = await runFailure(await pressed(ctx, [await approval(ctx)]));

		// THEN nothing is recorded, the reason is said, and no other question stood in for it
		expect(error.code).toBe(code);
		expect(error.message).toContain(why);
		expect(typed).toBe(0);
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		expect(await Effect.runPromise(readEvents(ctx))).toEqual([]);
	});

	it("should not ask once a passkey is confirmed, or when the passkeys can't be read", async () => {
		// GIVEN one Mac with a confirmed passkey, and one whose passkeys file is damaged
		const mac = macThatSays({ answer: "yes" });
		const withKey = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(withKey);
		await enrolledKey(withKey);
		const damaged = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(damaged);
		mkdirSync(dirname(passkeysFileOf(damaged)), { recursive: true });
		writeFileSync(passkeysFileOf(damaged), "{");

		// WHEN each is sent an unsigned batch
		const enrolled = await runFailure(await pressed(withKey, [await approval(withKey)]));
		const unread = await runFailure(await pressed(damaged, [await approval(damaged)]));

		// THEN neither asked, and nothing is recorded
		expect(enrolled.message).toContain("a passkey is enrolled here");
		expect(unread.code).not.toBe("needs-approval");
		expect(mac.asked).toEqual([]);
		expect(isScriptApproved(await postOf(withKey))).toBe(false);
		expect(isScriptApproved(await postOf(damaged))).toBe(false);
	});

	it("should ask when a passkey was enrolled but never confirmed", async () => {
		// GIVEN such a passkey
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		await enrolledKey(ctx, false);

		// WHEN the batch is sent
		await run(await pressed(ctx, [await approval(ctx)]));

		// THEN the Mac's yes counts
		expect(isScriptApproved(await postOf(ctx))).toBe(true);
	});

	it("should record nothing when a passkey is confirmed, or the script changes, while it asks", async () => {
		// GIVEN two Macs asking, where meanwhile one gets a passkey and the other another script
		const enrols: Context = testContext({
			ownerPrompt: macThatSays(
				{ answer: "yes" },
				Effect.suspend(() => Effect.promise(() => enrolledKey(enrols))),
			).ownerPrompt,
		});
		const changes: Context = testContext({
			ownerPrompt: macThatSays(
				{ answer: "yes" },
				Effect.suspend(() =>
					updatePost(changes, SLUG, "test", (post) =>
						Effect.succeed({ ...post, script: { file: "script.md", hash: "another" } }),
					).pipe(Effect.orDie),
				),
			).ownerPrompt,
		});
		await scriptWaiting(enrols);
		await scriptWaiting(changes);

		// WHEN their owners say yes
		const enrolled = await runFailure(await pressed(enrols, [await approval(enrols)]));
		const changed = await runFailure(await pressed(changes, [await approval(changes)]));

		// THEN neither yes counts
		expect(enrolled.message).toContain("a passkey is enrolled here");
		expect(changed.code).toBe("stale");
		expect(isScriptApproved(await postOf(enrols))).toBe(false);
		expect(isScriptApproved(await postOf(changes))).toBe(false);
	});

	it.each<[string, Partial<Post>]>([
		[
			"another audio",
			{
				audio: {
					file: "audio/new.m4a",
					hash: "new",
					origin: "mine",
					kind: "speech",
					durationSec: 4,
					source: "new.m4a",
				},
			},
		],
		[
			"a beat that continues",
			{
				beats: {
					inputHash: "b",
					items: [
						{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
						{ index: 1, start: 2, end: 4, text: "two", prompt: "a blue sky", continues: true },
					],
				},
			},
		],
		["another look for every beat", { world: "dream" as never }],
	])("should record nothing when the post gets %s while the Mac asks", async (_, change) => {
		// GIVEN a Mac asking about a script, whose post an agent changes meanwhile
		const ctx: Context = testContext({
			ownerPrompt: macThatSays(
				{ answer: "yes" },
				Effect.suspend(() =>
					updatePost(ctx, SLUG, "test", (post) => Effect.succeed({ ...post, ...change })).pipe(
						Effect.orDie,
					),
				),
			).ownerPrompt,
		});
		await scriptWaiting(ctx);

		// WHEN its owner says yes
		const error = await runFailure(await pressed(ctx, [await approval(ctx)]));

		// THEN the approval, which would have covered what the user never saw, isn't recorded
		expect(error.code).toBe("stale");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should say what to do next in the message itself, naming the post by its title", async () => {
		// GIVEN a titled post whose script changed since the page showed it
		const ctx = testContext({ ownerPrompt: macThatSays({ answer: "no" }).ownerPrompt });
		await scriptWaiting(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({ ...post, brief: { ...post.brief, title: "Bakery" } }),
			),
		);

		// WHEN an outdated approval is sent, and then one the owner cancels
		const stale = await runFailure(
			await pressed(ctx, [{ kind: "approve-script", post: SLUG, version: "older" }]),
		);
		const cancelled = await runFailure(await pressed(ctx, [await approval(ctx)]));

		// THEN each message, all the page shows of it, says it whole
		expect(stale.message).toBe(
			"Nothing was recorded: “Bakery”: its script, prompts, audio, pictures or voices changed since the page showed it. The page shows the new version: look at it, choose again, then confirm.",
		);
		expect(cancelled.message).toContain("the password was wrong");
		expect(cancelled.message).toContain("Your choices are still here: press the button again");
	});

	it("should approve a script again after a picture changed, by what the post says", async () => {
		// GIVEN an approved post whose draft waits, then a new picture in its world
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		seedWorld(ctx, "daylight", { style: "soft daylight" });
		await seedPost(ctx, SLUG, { ...withDraft(), world: "daylight" });
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE));
		const shown = await approval(ctx);
		const [added] = seedWorldPictures(ctx, "daylight", "window");

		// WHEN the user ticks it, once before the picture came and once after
		const early = await runFailure(await pressed(ctx, [shown]));
		await run(await pressed(ctx, [await approval(ctx)]));

		// THEN the first is refused unasked, and the second says it's again, and takes the picture in
		expect(early.code).toBe("stale");
		expect(mac.asked).toEqual([`record your approval of the script again for “${SLUG}”`]);
		const post = await postOf(ctx);
		expect(post.script?.approvedWorldPictures).toEqual({ daylight: [added] });
		// AND the draft still waits for its own review
		expect(stageOf(post)).toBe("draft");
	});

	it.each([
		["the approval, then the pick", false],
		["the pick, then the approval", true],
	])(
		"should refuse a pick the approval beside it would put out of date, sent as %s",
		async (_, pickFirst) => {
			// GIVEN beat 1's other image, made with its world's one picture, and a second picture since
			const mac = macThatSays({ answer: "yes" });
			const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
			seedWorld(ctx, "daylight", { style: "soft daylight" });
			const [first] = seedWorldPictures(ctx, "daylight", "window");
			await seedPost(ctx, SLUG, { ...withDraft(), world: "daylight" });
			await run(scriptApprove.run({ post: SLUG }, ctx, MODE));
			const attempt = (id: string, fields: Partial<AttemptLine>): AttemptLine => ({
				type: "attempt",
				id,
				at: "2026-12-11T09:00:00Z",
				job: "image",
				beat: 1,
				source: "generated",
				provider: "test",
				model: "test",
				file: `images/${id}.png`,
				hash: id,
				inputHash: id,
				prompt: "a sky",
				...fields,
			});
			const lines = [
				attempt("00000000000a", {
					world: "daylight",
					references: [{ world: "daylight", hash: first as string }],
				}),
				// The user's own picture, which no reference picture goes into.
				attempt("00000000000b", { source: "imported" }),
			];
			await run(AttemptHistory.use((history) => history.append(postDir(ctx, SLUG), lines)));
			mkdirSync(join(postDir(ctx, SLUG), "images"), { recursive: true });
			for (const line of lines) writeFileSync(join(postDir(ctx, SLUG), line.file), line.id);
			seedWorldPictures(ctx, "daylight", "door");
			const both = async (id: string) => {
				const pick = {
					kind: "judge-attempt",
					post: SLUG,
					version: beatImageVersionOf((await postOf(ctx)).beats?.items[1]),
					attempt: id,
					verdict: "pick",
				} as const;
				return pickFirst ? [pick, await approval(ctx)] : [await approval(ctx), pick];
			};

			// WHEN each is picked in the batch that approves the script again
			const refused = await runFailure(await pressed(ctx, await both("00000000000a")));
			const askedForRefused = mac.asked.length;
			const applied = await run(await pressed(ctx, await both("00000000000b")));

			// THEN the first is refused before the Mac asks, saying to do one of the two
			expect(refused.message).toContain("Do one of the two");
			expect(askedForRefused).toBe(0);
			// AND the second, which the new picture doesn't touch, is recorded with the approval
			expect(applied.recorded).toHaveLength(2);
		},
	);

	it.each([
		["the approval, then the pick", false],
		["the pick, then the approval", true],
	])(
		"should refuse a pick that moves its beat to another world beside the approval, sent as %s",
		async (_, pickFirst) => {
			// GIVEN a script approved in the world paper, which has a new picture, and beat 1's try in ink
			const mac = macThatSays({ answer: "yes" });
			const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
			seedWorld(ctx, "paper", { style: "paper" });
			seedWorld(ctx, "ink", { style: "ink" });
			await seedPost(ctx, SLUG, { ...withDraft(), world: "paper" });
			await run(scriptApprove.run({ post: SLUG }, ctx, MODE));
			const tried: AttemptLine = {
				type: "attempt",
				id: "00000000000c",
				at: "2026-12-11T09:00:00Z",
				job: "image",
				beat: 1,
				source: "generated",
				provider: "test",
				model: "test",
				file: "images/ink.png",
				hash: "c",
				inputHash: "c",
				prompt: "a sky",
				world: "ink",
			};
			await run(AttemptHistory.use((history) => history.append(postDir(ctx, SLUG), [tried])));
			mkdirSync(join(postDir(ctx, SLUG), "images"), { recursive: true });
			writeFileSync(join(postDir(ctx, SLUG), tried.file), "ink");
			seedWorldPictures(ctx, "paper", "sheet");
			const before = await postOf(ctx);
			const pick = {
				kind: "judge-attempt",
				post: SLUG,
				version: beatImageVersionOf(before.beats?.items[1]),
				attempt: tried.id,
				verdict: "pick",
			} as const;
			const approve = await approval(ctx);

			// WHEN both are confirmed at once
			const error = await runFailure(
				await pressed(ctx, pickFirst ? [pick, approve] : [approve, pick]),
			);

			// THEN nothing is recorded, before the Mac asks, and it says which to do first
			expect(error.message).toContain("Confirm the image first");
			expect(mac.asked).toEqual([]);
			expect(await postOf(ctx)).toEqual(before);
			// AND the pick alone goes through, and moves the beat
			await run(await pressed(ctx, [pick]));
			expect((await postOf(ctx)).beats?.items[1]?.world).toBe("ink");
		},
	);

	it.each([
		["was edited", (file: string) => writeFileSync(file, "Another story.\n")],
		["is gone", (file: string) => rmSync(file)],
	])("should refuse to approve a script whose file %s since it was saved", async (_, change) => {
		// GIVEN a saved script, then its file changed by hand, which leaves the version as it was
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		change(join(postDir(ctx, SLUG), "script.md"));

		// WHEN the user approves it on the page
		const error = await runFailure(await pressed(ctx, [await approval(ctx)]));

		// THEN it's refused before the Mac asks, since the saved text isn't the one shown
		expect(error.message).toContain("script.md");
		expect(mac.asked).toEqual([]);
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should save and approve the text the user edits on the page, whatever its file says", async () => {
		// GIVEN a script whose file was edited by hand since it was saved
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		writeFileSync(join(postDir(ctx, SLUG), "script.md"), "Another story.\n");
		const shown = await approval(ctx);

		// WHEN the user edits that text on the page and approves it at once
		await run(
			await pressed(ctx, [
				{ kind: "edit-script", post: SLUG, version: shown.version, text: "My story." },
				shown,
			]),
		);

		// THEN their text is the one saved and approved
		expect(readFileSync(join(postDir(ctx, SLUG), "script.md"), "utf8")).toContain("My story.");
		expect(isScriptApproved(await postOf(ctx))).toBe(true);
	});

	it("should refuse an outdated batch before asking, closing any prompt already open", async () => {
		// GIVEN a page that showed an older script
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);

		// WHEN its approval is sent
		const error = await runFailure(
			await pressed(ctx, [{ kind: "approve-script", post: SLUG, version: "older" }]),
		);

		// THEN the Mac isn't asked, and a prompt another program opened is closed with it
		expect(error.code).toBe("stale");
		expect(mac.asked).toEqual([]);
		expect(mac.closed()).toBe(1);
	});

	it("should refuse what a command would refuse before asking, closing any prompt already open", async () => {
		// GIVEN a script waiting, and batches its commands or the page can't take
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const approve = await approval(ctx);
		const at = { post: SLUG, version: approve.version };
		const refused: ReadonlyArray<ReadonlyArray<BatchItem>> = [
			[approve, approve],
			[{ ...approve, post: "2026-12-11-elsewhere" }],
			[{ kind: "edit-hook", ...at, hook: "far too many words for a hook on the screen" }],
			[{ kind: "edit-prompt", ...at, beat: 9, prompt: "a door" }],
			[{ kind: "edit-prompt", ...at, beat: 0, prompt: "   " }],
			[{ kind: "edit-script", ...at, text: "   " }],
		];

		// WHEN each is sent
		const errors = [];
		for (const items of refused) errors.push(await runFailure(await pressed(ctx, items)));

		// THEN all are refused with no prompt, and none another program opened is left for the user
		expect(errors.map((error) => error.code)).toEqual(refused.map(() => "usage"));
		expect(mac.asked).toEqual([]);
		expect(mac.closed()).toBe(refused.length);
	});

	it("should close another program's prompt when its requests used up the user's nonce", async () => {
		// GIVEN the user's press, whose nonce was dropped for the many another program asked for
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const nonces = await Effect.runPromise(makeNonces(ctx));
		const nonce = await Effect.runPromise(nonces.issue);
		for (let n = 0; n < 40; n++) await Effect.runPromise(nonces.issue);

		// WHEN it arrives
		const request = { nonce, batch: JSON.stringify({ items: [await approval(ctx)] }) };
		const error = await runFailure(recordOnComputer(ctx, nonces, request, [SLUG]));

		// THEN it's refused, and the prompt open with the words the user expects closes
		expect(error.message).toContain("expired");
		expect(mac.asked).toEqual([]);
		expect(mac.closed()).toBe(1);
	});

	it("should say the slug when a post that isn't on the page has the same name", async () => {
		// GIVEN a script waiting, and its fork with the same title, on no page
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		await scriptWaiting(ctx, "2026-12-11-fork");
		for (const slug of [SLUG, "2026-12-11-fork"]) {
			await Effect.runPromise(
				updatePost(ctx, slug, "test", (post) =>
					Effect.succeed({ ...post, brief: { ...post.brief, title: "Bakery" } }),
				),
			);
		}

		// WHEN the first is approved
		await run(await pressed(ctx, [await approval(ctx)]));

		// THEN the prompt says which one
		expect(mac.asked).toEqual([`record your approval of the script of “Bakery” (${SLUG})`]);
	});

	it("should check a pick against the prompt its batch gives the beat", async () => {
		// GIVEN a picture made from beat 1's earlier prompt, and one made from the prompt it has now
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const made = (id: string, prompt: string) => ({
			type: "attempt" as const,
			id,
			at: "2026-12-11T09:00:00Z",
			job: "image" as const,
			beat: 1,
			source: "imported" as const,
			provider: "test",
			model: "test",
			file: `images/${id}.png`,
			hash: id,
			inputHash: id,
			prompt,
		});
		const lines = [made("00000000000a", "a grey sky"), made("00000000000b", "a blue sky")];
		await run(AttemptHistory.use((history) => history.append(postDir(ctx, SLUG), lines)));
		mkdirSync(join(postDir(ctx, SLUG), "images"), { recursive: true });
		for (const line of lines) writeFileSync(join(postDir(ctx, SLUG), line.file), line.id);
		const { version } = await approval(ctx);
		const backToGrey = { kind: "edit-prompt", post: SLUG, version, beat: 1, prompt: "a grey sky" };
		const pick = (attempt: string) =>
			({ kind: "judge-attempt", post: SLUG, version: "none", attempt, verdict: "pick" }) as const;

		// WHEN the earlier prompt comes back with a pick of each
		const other = await runFailure(
			await pressed(ctx, [backToGrey as BatchItem, pick("00000000000b")]),
		);
		const askedForOther = mac.asked.length;
		const applied = await run(await pressed(ctx, [backToGrey as BatchItem, pick("00000000000a")]));

		// THEN the one from another prompt is refused before the Mac asks, and the other recorded
		expect(other.code).toBe("conflict");
		expect(askedForOther).toBe(0);
		expect(applied.recorded).toHaveLength(2);
		expect((await postOf(ctx)).beats?.items[1]?.image?.attempt).toBe("00000000000a");
	});

	it("should take one press once", async () => {
		// GIVEN a batch sent twice under one nonce, as a double click would
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const send = await pressed(ctx, [await approval(ctx)]);
		await run(send);

		// WHEN the second arrives
		const error = await runFailure(send);

		// THEN it's refused, the Mac was asked once, and the prompt the first opened is left alone
		expect(error.message).toContain("already used");
		expect(mac.asked).toHaveLength(1);
		expect(mac.closed()).toBe(0);
	});

	it("should save a prompt edited before the approval, and refuse one after it", async () => {
		// GIVEN a script waiting, on a Mac with no passkey
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const edit = async (prompt: string): Promise<BatchItem> => ({
			kind: "edit-prompt",
			post: SLUG,
			version: (await approval(ctx)).version,
			beat: 0,
			prompt,
		});

		// WHEN a prompt is edited and approved at once, then edited again
		await run(await pressed(ctx, [await edit("a green door"), await approval(ctx)]));
		const again = await runFailure(await pressed(ctx, [await edit("a blue door")]));

		// THEN the first is saved and approved, and the second refused before the Mac asks
		const post = await postOf(ctx);
		expect(post.beats?.items[0]?.prompt).toBe("a green door");
		expect(isScriptApproved(post)).toBe(true);
		expect(again.message).toContain("approved already");
		expect(mac.asked).toEqual([
			`record your change to an image prompt and your approval of the script of “${SLUG}”`,
		]);
	});

	it("should record nothing when it's stopped while the Mac asks", async () => {
		// GIVEN a prompt nobody has answered yet
		const opened = Deferred.makeUnsafe<void>();
		const mac = macThatSays(Effect.never, Deferred.succeed(opened, undefined));
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const send = await pressed(ctx, [await approval(ctx)]);

		// WHEN the tab closes
		await run(
			Effect.gen(function* () {
				const sending = yield* Effect.forkChild(send);
				yield* Deferred.await(opened);
				yield* Fiber.interrupt(sending);
			}),
		);

		// THEN nothing is recorded
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should record nothing when it's stopped in the very moment of the yes", async () => {
		// GIVEN a request whose tab closes in the very moment its owner says yes
		let sending: Fiber.Fiber<unknown, unknown> | undefined;
		const mac = macThatSays(
			Effect.sync(() => {
				sending?.interruptUnsafe();
				return { answer: "yes" } as const;
			}).pipe(Effect.uninterruptible),
		);
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await scriptWaiting(ctx);
		const send = await pressed(ctx, [await approval(ctx)]);

		// WHEN it ends
		await run(
			Effect.gen(function* () {
				sending = yield* Effect.forkChild(send);
				yield* Fiber.await(sending);
			}),
		);

		// THEN neither the approval nor its event is there
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		expect(await Effect.runPromise(readEvents(ctx))).toEqual([]);
	});
});

describe("a post with a brand of its own", () => {
	const voiceCalled = (voiceId: string) => ({
		narrator: {
			provider: "elevenlabs",
			voiceId,
			languages: ["en"] as const,
		},
	});
	/** Brand north's narrator is another voice than brand.json's. */
	const north = fakePorts({
		brands: fakeBrands({ north: { brand: { voices: voiceCalled("v-north") } } }),
	});
	const spoken = { spoken: { characters: 10, voices: ["narrator"] } };

	/** A post whose saved script waits for approval. */
	const seedSpoken = async (ctx: Context, slug: string, brand?: string) => {
		const text = "[voice: narrator]\nHello.\n";
		await seedPost(ctx, slug, {
			...(brand === undefined ? {} : { brand }),
			script: { ...spoken, file: "script.md", hash: hashOf(text) },
		});
		writeFileSync(join(postDir(ctx, slug), "script.md"), text);
	};

	/** The approval of `slug`'s script, at the version the page lists. */
	const approvalShown = async (ctx: Context, slug: string, ports = north) => {
		const inbox = await run(readInbox(ctx, [slug]), ports);
		const entry = inbox.entries.find((shown) => shown.kind === "script");
		return { kind: "approve-script", post: slug, version: entry?.version ?? "" } as const;
	};

	it("should approve each post's voices as its own brand has them", async () => {
		// GIVEN two scripts naming one voice: one post is north's, the other uses brand.json
		const ctx = testContext({ brand: { voices: voiceCalled("v-default") } });
		await seedSpoken(ctx, SLUG, "north");
		await seedSpoken(ctx, OTHER);

		// WHEN the page approves both as it lists them
		const signed = await signedBy(ctx, {
			items: [await approvalShown(ctx, SLUG), await approvalShown(ctx, OTHER)],
		});
		await run(applyBatch(ctx, signed, [SLUG, OTHER]), north);

		// THEN each approval holds its own brand's voice, the one its voice-over is made with
		expect((await postOf(ctx)).script?.approvedVoices).toEqual({ narrator: "elevenlabs:v-north" });
		expect((await postOf(ctx, OTHER)).script?.approvedVoices).toEqual({
			narrator: "elevenlabs:v-default",
		});
	});

	it("should refuse an approval when the brand's voice changed since the page showed it", async () => {
		// GIVEN north's script as the page listed it, and another narrator in north since
		const ctx = testContext();
		await seedSpoken(ctx, SLUG, "north");
		const signed = await signedBy(ctx, { items: [await approvalShown(ctx, SLUG)] });
		const changed = fakePorts({
			brands: fakeBrands({ north: { brand: { voices: voiceCalled("v-new") } } }),
		});

		// WHEN the approval arrives
		const error = await runFailure(applyBatch(ctx, signed, [SLUG]), changed);

		// THEN it's refused as out of date, and nothing is recorded
		expect(error.code).toBe("stale");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
	});

	it("should put the whole batch back when a voice changes while it's being recorded", async () => {
		// GIVEN a script read by brand.json's narrator, who changes once the batch's first edit is saved
		const promptSaved = (): boolean =>
			readFileSync(join(postDir(ctx, OTHER), "post.json"), "utf8").includes("a green field");
		const ctx: Context = testContext({
			brand: { voices: voiceCalled("v1") },
			brandNow: () => ({ brand: { voices: voiceCalled(promptSaved() ? "v2" : "v1") }, issues: [] }),
		});
		await scriptWaiting(ctx, OTHER);
		await seedSpoken(ctx, SLUG);
		const { version } = await approvalShown(ctx, OTHER);
		const signed = await signedBy(ctx, {
			items: [
				{ kind: "edit-prompt", post: OTHER, version, beat: 1, prompt: "a green field" },
				await approvalShown(ctx, SLUG),
			],
		});

		// WHEN the batch runs
		const error = await runFailure(applyBatch(ctx, signed, [SLUG, OTHER]));

		// THEN the approval is refused, naming the voice, and the other post's edit is put back
		expect(error.message).toContain("changed (the voice narrator) while you were asked");
		expect(isScriptApproved(await postOf(ctx))).toBe(false);
		expect((await postOf(ctx, OTHER)).beats?.items[1]?.prompt).toBe("a blue sky");
	});

	it.each(["approve-script", "review-draft"] as const)(
		"should list the post but refuse %s before the Mac asks, when its brand is gone",
		async (kind) => {
			// GIVEN a post of a brand whose file was removed, and a Mac that would say yes
			const mac = macThatSays({ answer: "yes" });
			const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
			if (kind === "approve-script") await seedSpoken(ctx, SLUG, "north");
			else await seedPost(ctx, SLUG, { ...withDraft(), brand: "north" });
			const gone = fakePorts();
			const inbox = await run(readInbox(ctx, [SLUG]), gone);
			const version = (await postOf(ctx)).draft?.hash ?? "";
			const item: BatchItem =
				kind === "approve-script"
					? await approvalShown(ctx, SLUG, gone)
					: { kind, post: SLUG, version, decision: "approve", notes: [] };

			// WHEN the user presses the button
			const nonces = await Effect.runPromise(makeNonces(ctx));
			const nonce = await Effect.runPromise(nonces.issue);
			const request = { nonce, batch: JSON.stringify({ items: [item] }) };
			const error = await runFailure(recordOnComputer(ctx, nonces, request, [SLUG]), gone);

			// THEN the page still showed the post, and the refusal names the missing brand
			expect(inbox.entries).toHaveLength(1);
			expect(error.code).toBe("not-found");
			expect(error.message).toContain("north");
			// AND the Mac never asked
			expect(mac.asked).toEqual([]);
		},
	);
});
