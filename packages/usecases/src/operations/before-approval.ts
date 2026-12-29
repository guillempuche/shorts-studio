// A price before the user approves the script: a dry run the caller asked for plans the post once
// more, on a copy in memory that holds the approval `script approve` would record now. Skipping the
// approval check instead would price too low: the pictures sent with each image come from that record.

import type { Post } from "@shorts-studio/domain/post";
import type { ShortsError } from "@shorts-studio/kernel";
import { Effect, Result, Schema } from "effect";
import type { Context } from "../context.ts";
import type { Budget } from "../ledger.ts";
import type { RunMode } from "../operation.ts";
import { isScriptTextApproved, nextBeforeApproval } from "./post.ts";
import { scriptApprovedNow } from "./script.ts";

/** Why the real run of a priced dry run would be refused now. */
export const WaitsFor = Schema.Struct({
	what: Schema.Literals(["approval", "prompts"]),
	why: Schema.String,
});

/** On a dry run's result, only while its real run waits for something. */
export const WaitsForField = { waitsFor: Schema.optionalKey(WaitsFor) };

/** What a dry run of audio adds when only the user's approval is missing: why, and what's next. */
export const waitForApproval = (ctx: Context, post: Post, budget: Budget, refused: ShortsError) => {
	// Audio needs only the script's text approved, so with that in place it's a voice that changed.
	const onlyVoiceChanged = isScriptTextApproved(post);
	return Effect.map(nextBeforeApproval(ctx, post, budget, onlyVoiceChanged), (next) => ({
		waitsFor: { what: "approval" as const, why: refused.message },
		...next,
	}));
};

/** A line of a dry run's text for what its real run waits for, or none. */
export const waitsForLine = (waitsFor: typeof WaitsFor.Type | undefined): string =>
	waitsFor === undefined ? "" : `\nNot yet: ${waitsFor.why}`;

/** How the price shown with the approval step is planned: as a dry run asked for before it. */
export const PRICE_ONLY: RunMode = { dryRun: true, confirmed: false, beforeApproval: true };

/**
 * What `plan` gives for `post`, or, on a dry run the caller asked for, what it would give once the
 * user approves it; `refused` then holds why a real run is refused now. `withStandIns` is the post
 * with stand-ins for what isn't written yet, or `post` itself. The approved copy reaches only `plan`,
 * and only the plan comes back, so nothing can write the copy or pay from it.
 */
export const planBeforeApproval = Effect.fn("planBeforeApproval")(function* <A, R>(
	ctx: Context,
	post: Post,
	mode: RunMode,
	plan: (post: Post) => Effect.Effect<A, ShortsError, R>,
	{
		withStandIns = post,
		onApprovedCopy = (error) => error,
	}: {
		readonly withStandIns?: Post;
		/** Turns a failure to plan the approved copy into what it means before the approval. */
		readonly onApprovedCopy?: (error: ShortsError) => ShortsError;
	} = {},
): Effect.fn.Return<{ readonly plan: A; readonly refused?: ShortsError }, ShortsError, R> {
	const planAsItIs = yield* Effect.result(plan(post));
	if (Result.isSuccess(planAsItIs)) return { plan: planAsItIs.success };
	const refused = planAsItIs.failure;

	const { script } = withStandIns;
	const askedForDryRun = mode.dryRun && mode.beforeApproval === true;
	// The approval, or what the stand-ins fill in, may be all that's missing.
	const copyMayPass = refused.code === "needs-approval" || withStandIns !== post;
	if (!askedForDryRun || !copyMayPass || script === undefined) {
		return yield* Effect.fail(refused);
	}

	const planned = yield* scriptApprovedNow(ctx, withStandIns, script).pipe(
		Effect.flatMap((approved) => plan({ ...withStandIns, script: approved })),
		Effect.mapError(onApprovedCopy),
	);
	return { plan: planned, refused };
});
