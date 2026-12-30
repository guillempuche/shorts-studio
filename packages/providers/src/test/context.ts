// Test helpers for the providers: a `ProviderContext` in a temporary folder, and a provider's
// service built over it. Paid services point at a closed local port unless a test gives their
// URL, so nothing reaches the real ones. Only tests import this file.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Host } from "@shorts-studio/kernel";
import { runProcess, startPiped } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/usecases/context";
import { testContext } from "@shorts-studio/usecases/test/context";
import { Clock, Duration, Effect, type Layer, type Context as Services } from "effect";
import type { HttpClient } from "effect/http";
import { type ProviderEnv, withEnv } from "../env.ts";
import type { ProviderContext } from "../node.ts";

/** A macOS machine running the installed binary, with nothing named in `tools`. */
export const TEST_HOST: Host = {
	platform: "darwin",
	inClone: false,
	searchPath: ["/usr/bin", "/bin"],
	pathExt: [],
};

export const providerContext = (
	overrides: Partial<ProviderContext> & {
		readonly secrets?: Readonly<Record<string, string>>;
	} = {},
): ProviderContext => {
	const { endpoints, run, startPiped: piped, secrets, tool, host, ...rest } = overrides;
	const ctx: Context = testContext({ ...rest, ...(secrets !== undefined ? { secrets } : {}) });
	return {
		...ctx,
		endpoints: endpoints ?? { fal: "http://127.0.0.1:1", together: "http://127.0.0.1:1" },
		run: run ?? runProcess,
		startPiped: piped ?? startPiped,
		tool: tool ?? ((name) => ({ path: name, from: "PATH" })),
		host: host ?? TEST_HOST,
	};
};

/** A provider's service, built from its layer over `ctx`. */
export const providerOf = <I, S, E>(
	service: Services.Key<I, S>,
	layer: Layer.Layer<I, E, ProviderEnv | HttpClient.HttpClient>,
	ctx: ProviderContext,
): Promise<S> => Effect.runPromise(service.pipe(Effect.provide(withEnv(layer, ctx))));

/**
 * The address of a local port that was open a moment ago, so connecting to it is refused, as a
 * service that can't be reached is. Not a port fetch blocks by itself, such as the 1 above.
 */
export const closedUrl = async (): Promise<string> => {
	const server = createServer();
	await new Promise<void>((listening) => server.listen(0, "127.0.0.1", () => listening()));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	await new Promise<void>((closed) => server.close(() => closed()));
	return url;
};

/** A provider's pauses are at most this: 1 s between checks, 0.8 s before a last retry. */
const LONGEST_PAUSE = Duration.seconds(2);

/**
 * Runs `effect` without its short pauses, between checks on a waiting request or before a retry, so
 * a test takes only as long as its requests. The time limits on requests are longer than any pause,
 * so they still run on the real clock.
 */
export const runWithoutPauses = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
	Effect.runPromise(
		Clock.Clock.pipe(
			Effect.flatMap((clock) =>
				effect.pipe(
					Effect.provideService(Clock.Clock, {
						currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
						currentTimeMillis: clock.currentTimeMillis,
						currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
						currentTimeNanos: clock.currentTimeNanos,
						monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
						monotonicTimeNanos: clock.monotonicTimeNanos,
						sleep: (duration) =>
							Duration.isLessThanOrEqualTo(duration, LONGEST_PAUSE)
								? Effect.yieldNow
								: clock.sleep(duration),
					}),
				),
			),
		),
	);
