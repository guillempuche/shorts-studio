// The address rows real providers give, which env.ts builds for each of them.

import { withEnv } from "@shorts-studio/manifest";
import { Transcriber } from "@shorts-studio/usecases/audio/ports";
import { ImageMaker } from "@shorts-studio/usecases/images/ports";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { falLayer } from "./fal.ts";
import { providerContext } from "./test/context.ts";
import { togetherLayer } from "./together.ts";

describe("addressChecks", () => {
	/** The checks of FAL and Together, with these addresses. */
	const checksWith = (endpoints: Readonly<Record<string, string>>) =>
		Effect.runPromise(
			Effect.gen(function* () {
				const fal = yield* ImageMaker;
				const together = yield* Transcriber;
				return { fal: yield* fal.checks, together: yield* together.checks };
			}).pipe(
				Effect.provide(
					withEnv(Layer.merge(falLayer, togetherLayer), providerContext({ endpoints })),
				),
			),
		);

	it.each(["fal", "together"] as const)(
		"should warn when SHORTS_<P>_URL sends %s's requests elsewhere",
		async (provider) => {
			// GIVEN the provider's address overridden
			// WHEN its checks run
			const checks = (await checksWith({ [provider]: "http://127.0.0.1:9" }))[provider];

			// THEN one warning names the variable and the address
			const variable = `SHORTS_${provider.toUpperCase()}_URL`;
			expect(checks).toHaveLength(1);
			expect(checks[0]).toMatchObject({ name: variable, status: "warn" });
			expect(checks[0]?.detail).toContain("http://127.0.0.1:9");
			expect(checks[0]?.fix).toContain(`Unset ${variable}`);
		},
	);

	it("should give no row for a provider at its own address", async () => {
		// GIVEN no address overridden
		// WHEN the checks run
		// THEN neither provider has a row
		expect(await checksWith({})).toEqual({ fal: [], together: [] });
	});
});
