import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { testContext } from "../test/context.ts";
import { PasskeyStatus, requireUser } from "./user-decisions.ts";

const passkeys = (confirmed: boolean) =>
	Layer.succeed(PasskeyStatus, PasskeyStatus.of({ confirmed: () => Effect.succeed(confirmed) }));

const refusal = (command: string, confirmed: boolean) =>
	Effect.runPromise(
		requireUser(testContext({ agentShell: "CLAUDECODE" }), command).pipe(
			Effect.flip,
			Effect.provide(passkeys(confirmed)),
		),
	);

describe("requireUser", () => {
	it("should name the review page in an agent's shell once a passkey is enrolled", async () => {
		// GIVEN an agent's shell, and a confirmed passkey
		// WHEN it asks to approve a script
		const error = await refusal("script approve --post demo", true);

		// THEN it is refused, and the fix offers the review page beside the user's terminal
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("decide on the review page");
	});

	it("should leave the review page out while no passkey is enrolled", async () => {
		// GIVEN an agent's shell, and no confirmed passkey
		// WHEN it asks to approve a script
		const error = await refusal("script approve --post demo", false);

		// THEN the fix names only the user's terminal
		expect(error.code).toBe("needs-approval");
		expect(error.fix).not.toContain("review page");
	});

	it("should leave the review page out for a command the page can't decide", async () => {
		// GIVEN an agent's shell, and a confirmed passkey
		// WHEN it asks to enrol a passkey, which only the terminal does
		const error = await refusal("review passkey add", true);

		// THEN the fix names only the user's terminal
		expect(error.fix).not.toContain("review page");
	});
});
