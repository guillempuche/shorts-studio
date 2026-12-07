// Running a command against a lock that stays busy, without waiting out its 10 s.

import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { LOCK_WAIT_MS } from "../lock.ts";

/**
 * Clock jumps before giving up, 10 ms of real time apart: about 4 s, so a stuck lock fails here
 * with a message rather than at vitest's 5 s. A lock gives up within two on a quick machine.
 */
const MAX_JUMPS = 400;

/**
 * The error `effect` gives up with while another command holds its lock: the test clock jumps
 * past the wait instead of the test waiting for it.
 */
export const failurePastLockWait = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
	Effect.runPromise(
		Effect.gen(function* () {
			const waiting = yield* Effect.forkChild(Effect.flip(effect));
			// A jump only wakes a retry already asleep, and the first try settles in real time (file
			// I/O, and a promise asking when the holder started). So jump again until the fiber
			// ends: once it sleeps, the next jump runs it past the wait.
			for (let jump = 0; jump < MAX_JUMPS; jump++) {
				yield* TestClock.adjust(LOCK_WAIT_MS + 1_000);
				const ended = yield* TestClock.withLive(
					Fiber.await(waiting).pipe(Effect.timeoutOption("10 millis")),
				);
				if (Option.isSome(ended)) return yield* Fiber.join(waiting);
			}
			yield* Fiber.interrupt(waiting);
			return yield* Effect.die(`The lock was still waiting after ${MAX_JUMPS} clock jumps.`);
		}).pipe(Effect.provide(TestClock.layer())),
	);
