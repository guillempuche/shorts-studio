import type { Context } from "@shorts-studio/manifest";
import { readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { applyBatch } from "../review-page/apply.ts";
import { scriptVersionOf } from "../review-page/inbox.ts";
import { run } from "../test/fakes.ts";
import { seedPost, seedUpToDate, seedWithScript, withDraft } from "../test/posts.ts";
import { signedBy } from "../test/signed.ts";
import { reviewWait } from "./review.ts";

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
	await seedWithScript(ctx, OTHER);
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
		expect(pending).toEqual({ status: "pending", since: 0, posts: [] });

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
