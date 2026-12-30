// Sending a paid request to a provider's queue so it's never lost: reserving its cost, sending it
// and saving it in post.json finish together, whatever stops the run. Images and AI clips both
// send this way.

import { fail, type ShortsError } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { Effect, Fiber } from "effect";

/** How long sending one request may take. A Ctrl-C waits up to this for the answer to save. */
export const SUBMIT_DEADLINE = "60 seconds";

/**
 * `submit`, failing once `SUBMIT_DEADLINE` passes without an answer. The request may have been
 * taken, so the failure is a plain `provider` one: its cost stays counted.
 */
export const withSubmitDeadline = <A, R>(
	submit: Effect.Effect<A, ShortsError, R>,
	{ what, again }: { readonly what: string; readonly again: string },
): Effect.Effect<A, ShortsError, R> =>
	submit.pipe(
		Effect.timeoutOrElse({
			duration: SUBMIT_DEADLINE,
			orElse: () =>
				Effect.fail(
					fail(
						"provider",
						`The provider didn't answer ${what} within ${SUBMIT_DEADLINE}.`,
						`The request may have been taken, so its cost stays counted, and running it again pays for a new one. Run ${again} again later.`,
					),
				),
		}),
	);

/**
 * Runs `send` (reserve, submit, save) in a fiber nothing interrupts: stopped mid-send, the request
 * would be paid for and lost. On Ctrl-C it says it waits for the provider's answer, then lets the
 * send finish, so the next run resumes the request instead of paying for it again.
 */
export const sendUninterrupted = Effect.fnUntraced(function* <A, R>(
	ctx: Context,
	what: string,
	send: Effect.Effect<A, ShortsError, R>,
) {
	const sending = yield* Effect.forkChild(send, { uninterruptible: true });
	return yield* Fiber.join(sending).pipe(
		Effect.onInterrupt(() =>
			Effect.sync(() =>
				ctx.log(
					`${what}: waiting up to ${SUBMIT_DEADLINE} for the provider's answer, so its request is saved and not paid for twice`,
				),
			).pipe(Effect.andThen(Fiber.await(sending)), Effect.asVoid),
		),
	);
});
