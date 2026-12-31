import { type NextStep, typed } from "@shorts-studio/kernel";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import type { Post } from "../domain/post.ts";
import { testContext } from "../test/context.ts";
import type { Context } from "./context.ts";
import { askToApproveAgain, PasskeyStatus, requireUser } from "./user-decisions.ts";

const passkeys = (confirmed: boolean) =>
	Layer.succeed(PasskeyStatus, PasskeyStatus.of({ confirmed: () => Effect.succeed(confirmed) }));

const refusal = (command: string, confirmed: boolean) =>
	Effect.runPromise(
		requireUser(testContext({ agentShell: "CLAUDECODE" }), command).pipe(
			Effect.flip,
			Effect.provide(passkeys(confirmed)),
		),
	);

/** A computer that can ask its owner, as a Mac with a screen can. */
const CAN_ASK = { ...noOwnerPrompt, available: Effect.succeed({ available: true as const }) };

describe("requireUser", () => {
	it("should name the review page with no passkey when the computer can ask its owner", async () => {
		// GIVEN an agent's shell on a Mac, and no passkey
		const ctx = testContext({ agentShell: "CLAUDECODE", ownerPrompt: CAN_ASK });

		// WHEN it asks to approve a script
		const error = await Effect.runPromise(
			requireUser(ctx, "script approve --post demo").pipe(
				Effect.flip,
				Effect.provide(passkeys(false)),
			),
		);

		// THEN the fix offers the page beside the user's terminal
		expect(error.fix).toContain("decide on the review page");
	});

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

describe("askToApproveAgain", () => {
	const DEMO: Post = {
		manifestVersion: 1,
		slug: "demo",
		createdAt: "2026-12-30T09:00:00.000Z",
		revision: 1,
	};
	const ask = (ctx: Context, confirmed = false, fields: Partial<Post> = {}) =>
		Effect.runPromise(
			askToApproveAgain(ctx, { ...DEMO, ...fields }, "look at them").pipe(
				Effect.provide(passkeys(confirmed)),
			),
		);
	const short = (steps: ReadonlyArray<NextStep>) =>
		steps.map(({ by, tool, args, cli, or }) => ({ by, tool, args, cli, or }));
	const IN_TERMINAL = { by: "user", cli: typed("script approve --post demo") };

	it.each([
		["a passkey", {}, true],
		["a computer that can ask its owner", { ownerPrompt: CAN_ASK }, false],
	])(
		"should send the agent to the page first with %s, and the user's terminal as the other way",
		async (_, settings, confirmed) => {
			// GIVEN something that can confirm on the page

			// WHEN a run needs the script approved again
			const again = await ask(testContext(settings), confirmed);

			// THEN the agent starts the page on that post, or the user runs the command
			expect(short(again.nextSteps)).toEqual([
				expect.objectContaining({ by: "agent", tool: "review_serve", args: { post: "demo" } }),
				expect.objectContaining({ ...IN_TERMINAL, or: true }),
			]);
			// AND it's always the user who approves
			expect(again.fix).toMatch(/^Ask the user to look at them and approve the script again/u);
		},
	);

	it.each([
		["nothing can confirm there", {}],
		[
			"the page may record no decision",
			{ ownerPrompt: CAN_ASK, config: { review: { pageDecisions: false } } },
		],
	])("should name only the user's terminal when %s", async (_, settings) => {
		// GIVEN such a computer

		// WHEN a run needs the script approved again
		const again = await ask(testContext(settings));

		// THEN the page isn't mentioned
		expect(short(again.nextSteps)).toEqual([expect.objectContaining(IN_TERMINAL)]);
		expect(again.fix).not.toContain("review page");
	});

	it("should name only the user's terminal once the video is final, as the page asks nothing more", async () => {
		// GIVEN a Mac that can ask its owner, and a post whose video is final
		const ctx = testContext({ ownerPrompt: CAN_ASK });
		const final = { file: "final.mp4", hash: "f1", at: "2026-12-30T10:00:00.000Z" };

		// WHEN a run needs its script approved again
		const again = await ask(ctx, false, { final });

		// THEN only the terminal is named
		expect(short(again.nextSteps)).toEqual([expect.objectContaining(IN_TERMINAL)]);
	});
});
