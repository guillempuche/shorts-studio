import type { Context } from "@shorts-studio/manifest";
import { readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { applyBatch } from "../review-page/apply.ts";
import { run } from "../test/fakes.ts";
import { approveAsIs, SAVED_SCRIPT, seedPost, seedUpToDate, withDraft } from "../test/posts.ts";
import { signedBy } from "../test/signed.ts";
import { expectValidStep } from "../test/steps.ts";
import { reviewWait } from "./review.ts";
import { scriptVersionOf } from "./script.ts";

const SLUG = "2026-12-11-wait";
const OTHER = "2026-12-12-other";

const WAIT = { post: undefined, day: undefined, since: undefined, timeout: undefined };

/** The user asks for fixes on beats 0 and 1 of SLUG's draft, on the page. */
const fixOnPage = async (ctx: Context) => {
	const { draft } = await Effect.runPromise(readPost(ctx, SLUG));
	const signed = await signedBy(ctx, {
		items: [
			{
				kind: "review-draft",
				post: SLUG,
				version: draft?.hash ?? "",
				decision: "fix",
				beatNotes: [
					{ beat: 0, note: "too dark" },
					{ beat: 1, note: "cut sooner" },
				],
				notes: [],
			},
		],
	});
	await run(applyBatch(ctx, signed, [SLUG, OTHER]));
};

/** Approves OTHER's script on the page. */
const approveOtherOnPage = async (ctx: Context) => {
	const version = await Effect.runPromise(
		scriptVersionOf(ctx, await Effect.runPromise(readPost(ctx, OTHER))),
	);
	await run(
		applyBatch(
			ctx,
			await signedBy(ctx, { items: [{ kind: "approve-script", post: OTHER, version }] }),
			[SLUG, OTHER],
		),
	);
};

const seed = async (ctx: Context) => {
	await seedPost(ctx, SLUG, withDraft("d1"));
	await seedPost(ctx, OTHER, { script: SAVED_SCRIPT });
};

/** What makes `withDraft` wait for the approval: another script, and beat 1 without its picture. */
const changedWithPictureToMake = () => {
	const { beats } = withDraft();
	const items = (beats?.items ?? []).map(({ image, ...beat }) =>
		beat.index === 1 || image === undefined ? beat : { ...beat, image },
	);
	return {
		script: { ...withDraft().script, file: "script.md", hash: "changed" },
		beats: { inputHash: "b", items },
	};
};

describe("review wait", () => {
	it("should end on the user's submission with the decision and both notes, naming their beats", async () => {
		// GIVEN an agent waiting on the post, and the user then asking for fixes on the page
		const ctx = testContext();
		await seed(ctx);
		const result = await run(
			Effect.gen(function* () {
				const waiting = yield* Effect.forkChild(
					reviewWait.run({ ...WAIT, post: SLUG }, ctx, { dryRun: false, confirmed: true }),
				);
				yield* Effect.promise(() => fixOnPage(ctx));
				yield* TestClock.adjust("1 second");
				return yield* Fiber.join(waiting);
			}).pipe(Effect.provide(TestClock.layer())),
		);

		// THEN it ends submitted, with what post.json recorded and the next step
		expect(result.status).toBe("submitted");
		expect(result.posts).toMatchObject([
			{
				post: SLUG,
				stage: "needs-fix",
				review: {
					decision: "fix",
					beatNotes: [
						{ beat: 0, note: "too dark" },
						{ beat: 1, note: "cut sooner" },
					],
				},
			},
		]);
		expect(result.posts[0]?.next).toBeTruthy();
	});

	it("should end pending when the time runs out, and give back what came in before the next wait", async () => {
		// GIVEN an MCP wait that runs out with nothing submitted
		const ctx = testContext();
		await seed(ctx);
		const pending = await run(
			Effect.gen(function* () {
				const waiting = yield* Effect.forkChild(
					reviewWait.run(WAIT, ctx, { dryRun: false, confirmed: true, via: "mcp" }),
				);
				yield* TestClock.adjust("51 seconds");
				return yield* Fiber.join(waiting);
			}).pipe(Effect.provide(TestClock.layer())),
		);
		expect(pending).toMatchObject({ status: "pending", since: 0, posts: [] });
		// AND its steps are to wait on from there, or to look when the user says they decided
		expect(pending.nextSteps).toEqual([
			expect.objectContaining({ tool: "review_wait", args: { since: 0 } }),
			expect.objectContaining({ tool: "post_list", or: true }),
		]);
		for (const step of pending.nextSteps) expectValidStep(step, "a pending wait");

		// WHEN the user approves a script before the agent waits again with that since
		await approveOtherOnPage(ctx);
		const next = await run(
			reviewWait.run({ ...WAIT, since: pending.since }, ctx, { dryRun: false, confirmed: true }),
		);

		// THEN that wait returns the approval at once
		expect(next.status).toBe("submitted");
		expect(next.since).toBe(1);
		expect(next.posts).toMatchObject([{ post: OTHER, script: "approved" }]);
	});

	it("should lead on to the other posts waited for, and to none when it waited for one", async () => {
		// GIVEN two posts, and the user's approval of one
		const ctx = testContext();
		await seed(ctx);
		await approveOtherOnPage(ctx);
		const mode = { dryRun: false, confirmed: true };

		// WHEN an agent waited for both, and for that one alone
		const both = await run(reviewWait.run({ ...WAIT, since: 0 }, ctx, mode));
		const alone = await run(reviewWait.run({ ...WAIT, post: OTHER, since: 0 }, ctx, mode));

		// THEN the first goes on waiting after that approval
		expect(both.nextSteps).toEqual([
			expect.objectContaining({ tool: "review_wait", args: { since: 1 } }),
		]);
		// AND the second goes on with the post's own steps, in words too
		expect(alone.nextSteps.length).toBeGreaterThan(0);
		expect(alone.nextSteps).toEqual(alone.posts[0]?.nextSteps);
		expect(alone.next).toBe(alone.posts[0]?.next);
		// AND the text says what's next once for each
		const nexts = (o: typeof alone) => reviewWait.render?.(o).match(/Next: /gu)?.length;
		expect([nexts(both), nexts(alone)]).toEqual([2, 1]);
	});

	it("should go on waiting for the same day, in its text too", async () => {
		// GIVEN a wait for one day's posts
		const ctx = testContext();
		await seed(ctx);

		// WHEN it runs out
		const mode = { dryRun: false, confirmed: true };
		const pending = await run(
			reviewWait
				.run({ ...WAIT, day: "2026-12-07", timeout: "1s" }, ctx, mode)
				.pipe(
					Effect.forkChild,
					Effect.tap(TestClock.adjust("2 seconds")),
					Effect.flatMap(Fiber.join),
					Effect.provide(TestClock.layer()),
				),
		);

		// THEN the next wait is for that day, from the same place
		expect(pending.nextSteps[0]?.args).toEqual({ day: "2026-12-07", since: 0 });
		expect(reviewWait.render?.(pending)).toContain("review wait --day 2026-12-07 --since 0");
	});

	it("should say how to go on when the user decided in their terminal, which ends no wait", async () => {
		// GIVEN an agent waiting for a post whose script the user approves in the terminal
		const ctx = testContext();
		await seed(ctx);
		await approveAsIs(ctx, OTHER);

		// WHEN the wait runs out
		const mode = { dryRun: false, confirmed: true };
		const pending = await run(
			reviewWait
				.run({ ...WAIT, post: OTHER, timeout: "1s" }, ctx, mode)
				.pipe(
					Effect.forkChild,
					Effect.tap(TestClock.adjust("2 seconds")),
					Effect.flatMap(Fiber.join),
					Effect.provide(TestClock.layer()),
				),
		);

		// THEN beside waiting on, it names the post's own next step
		expect(pending.nextSteps[1]).toMatchObject({
			or: true,
			tool: "post_show",
			args: { post: OTHER },
		});
	});

	it("should say the price when the script waits for the approval again", async () => {
		// GIVEN a post whose script changed since the user approved it, with a picture to make
		const ctx = testContext();
		await seedPost(ctx, OTHER, {});
		await seedUpToDate(ctx, SLUG, { ...withDraft("d1"), ...changedWithPictureToMake() });

		// WHEN the user asks for fixes on the page
		await fixOnPage(ctx);
		const result = await run(
			reviewWait.run({ ...WAIT, post: SLUG, since: 0 }, ctx, { dryRun: false, confirmed: true }),
		);

		// THEN the post's approval step says what's left to pay for
		expect(result.posts[0]?.price).toMatchObject({ usd: 0.01, fits: true });
		expect(result.posts[0]?.next).toContain("First tell them the price: about $0.01");
	});

	it("should leave out submissions on other posts", async () => {
		// GIVEN a wait on SLUG, and a submission on OTHER only
		const ctx = testContext();
		await seed(ctx);
		await approveOtherOnPage(ctx);

		// WHEN the wait starts from before it, with a short timeout
		const result = await run(
			Effect.gen(function* () {
				const waiting = yield* Effect.forkChild(
					reviewWait.run({ ...WAIT, post: SLUG, since: 0, timeout: "5s" }, ctx, {
						dryRun: false,
						confirmed: true,
					}),
				);
				yield* TestClock.adjust("6 seconds");
				return yield* Fiber.join(waiting);
			}).pipe(Effect.provide(TestClock.layer())),
		);

		// THEN it ends pending
		expect(result.status).toBe("pending");
	});

	it("should fail at once for a name no post has, instead of waiting for it", async () => {
		// GIVEN no post called nope
		const ctx = testContext();
		await seed(ctx);

		// WHEN an agent waits for it
		const error = await run(
			reviewWait
				.run({ ...WAIT, post: "nope" }, ctx, { dryRun: false, confirmed: true })
				.pipe(Effect.flip),
		);

		// THEN it isn't found
		expect(error.code).toBe("not-found");
	});

	it("should refuse a timeout that isn't a time", async () => {
		const ctx = testContext();
		const error = await run(
			reviewWait
				.run({ ...WAIT, timeout: "soon" }, ctx, { dryRun: false, confirmed: true })
				.pipe(Effect.flip),
		);
		expect(error.code).toBe("usage");
	});
});
