// Running a command against a lock that stays busy, without waiting out its 10 s.

import { Clock, Duration, Effect } from "effect";

/**
 * A clock where every sleep ends at once and moves the time on by its length, so a retry loop
 * runs to its end without waiting, and the time it sees is the time its sleeps add up to. Nothing
 * has to move it from outside, so there is no moment to get wrong.
 */
const fastForwardClock = (): Clock.Clock => {
	// In nanoseconds: a jittered sleep isn't a whole number of milliseconds.
	let nanos = 0n;
	const millis = () => Number(nanos / 1_000_000n);
	const now = () => nanos;
	return {
		currentTimeMillisUnsafe: millis,
		currentTimeMillis: Effect.sync(millis),
		currentTimeNanosUnsafe: now,
		currentTimeNanos: Effect.sync(now),
		monotonicTimeNanosUnsafe: now,
		monotonicTimeNanos: Effect.sync(now),
		// An endless sleep throws here, which ends the test with a defect rather than a hang.
		sleep: (duration) =>
			Effect.sync(() => {
				nanos += Duration.toNanosUnsafe(duration);
			}),
	};
};

/**
 * The error `effect` gives up with while another command holds its lock: its sleeps between tries
 * end at once, so it runs past the wait without the test waiting for it. Only for an effect whose
 * waits all end, as a lock's do: one that retries for good would spin.
 */
export const failurePastLockWait = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
	Effect.runPromise(
		Effect.flip(effect).pipe(Effect.provideService(Clock.Clock, fastForwardClock())),
	);

/** Runs `effect` on the clock above, so the sleeps between its retries end at once. */
export const runPastWaits = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
	Effect.runPromise(effect.pipe(Effect.provideService(Clock.Clock, fastForwardClock())));
