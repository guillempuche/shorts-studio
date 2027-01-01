import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type NextStep, typed } from "@shorts-studio/kernel";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import type { Post } from "../domain/post.ts";
import type { WorldName } from "../domain/world.ts";
import { testContext } from "../test/context.ts";
import { type PostFields, SAVED_SCRIPT, seedPost } from "../test/posts.ts";
import type { Context } from "./context.ts";
import { postDir } from "./post-store.ts";
import {
	askToApproveAgain,
	decisionStep,
	PasskeyStatus,
	pageFirst,
	requireUser,
	scriptApprovalStep,
} from "./user-decisions.ts";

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
	const ask = async (ctx: Context, confirmed = false, fields: PostFields = {}) => {
		const post = await seedPost(ctx, "demo", { script: SAVED_SCRIPT, ...fields });
		return Effect.runPromise(
			askToApproveAgain(ctx, post, "look at them").pipe(Effect.provide(passkeys(confirmed))),
		);
	};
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
		["it runs over SSH", { ownerPrompt: { ...CAN_ASK, overSsh: true } }],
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

describe("pageFirst", () => {
	const POST: Post = {
		manifestVersion: 1,
		slug: "demo",
		createdAt: "2026-12-30T09:00:00.000Z",
		revision: 1,
	};
	const FINAL = { final: { file: "final.mp4", hash: "f1", at: "2026-12-30T10:00:00.000Z" } };
	const PICKED = {
		lookPicked: {
			world: "dream" as WorldName,
			attempt: "0123456789ab",
			at: "2026-12-30T10:00:00.000Z",
		},
	};
	const STEPS = {
		draft: decisionStep("post review --post demo --decision <decision>"),
		slides: decisionStep(
			"carousel review --post demo --platform tiktok --render r1 --decision <decision>",
		),
		look: decisionStep("world pick --post demo --name <world>", "the looks are ink, dream"),
	};
	const place = (ctx: Context, post: Post, step: NextStep, confirmed = false) =>
		Effect.runPromise(pageFirst(ctx, post, [step]).pipe(Effect.provide(passkeys(confirmed))));
	const onMac = () => testContext({ ownerPrompt: CAN_ASK });

	it.each([
		["a draft", STEPS.draft, {}],
		["slides", STEPS.slides, {}],
		["slides beside a final video", STEPS.slides, FINAL],
		["a look", STEPS.look, {}],
	] as const)("should put the page before the terminal for %s", async (_, step, fields) => {
		// GIVEN a Mac that can ask its owner
		// WHEN the step is placed
		const steps = await place(onMac(), { ...POST, ...fields }, step);

		// THEN the agent opens the page on that post, or the user runs the command, for one decision
		expect(steps).toEqual([
			expect.objectContaining({
				by: "agent",
				tool: "review_serve",
				args: { post: "demo" },
				decision: step.decision,
			}),
			expect.objectContaining({ by: "user", cli: step.cli, or: true, decision: step.decision }),
		]);
		// AND the decision stays theirs, and nothing speaks of approving a script
		expect(steps[0]?.note).toContain("their decision, never yours");
		expect(steps[0]?.note).not.toContain("script");
	});

	it.each([
		["a draft, once the video is final", STEPS.draft, FINAL],
		["another look, once one was picked", STEPS.look, PICKED],
		["slides of an archived post", STEPS.slides, { archivedAt: "2026-12-31T10:00:00.000Z" }],
	] as const)(
		"should name only the terminal for %s, which the page doesn't offer",
		async (_, step, fields) => {
			// GIVEN a Mac that can ask its owner, and such a post
			// WHEN the step is placed
			const steps = await place(onMac(), { ...POST, ...fields }, step);

			// THEN it's the user's command alone
			expect(steps).toEqual([expect.objectContaining({ by: "user", cli: step.cli })]);
			expect(steps[0]?.or).toBeUndefined();
		},
	);

	it("should name only the terminal over SSH, also with a passkey", async () => {
		// GIVEN a computer far away, with a passkey
		const ctx = testContext({ ownerPrompt: { ...noOwnerPrompt, overSsh: true } });

		// WHEN a draft waits for its review
		const steps = await place(ctx, POST, STEPS.draft, true);

		// THEN the page, whose address opens only there, isn't named
		expect(steps).toEqual([expect.objectContaining({ by: "user", cli: STEPS.draft.cli })]);
	});

	it("should not look whether the page can confirm when no step asks for a decision", async () => {
		// GIVEN a Mac that counts the checks
		let checks = 0;
		const available = Effect.sync(() => {
			checks += 1;
			return { available: true as const };
		});
		const ctx = testContext({ ownerPrompt: { ...noOwnerPrompt, available } });
		const render: NextStep = { by: "agent", tool: "draft_render", args: { post: "demo" } };

		// WHEN an agent's own step is placed, then a decision
		const untouched = await place(ctx, POST, render);
		const before = checks;
		await place(ctx, POST, STEPS.draft);

		// THEN only the decision started the check
		expect(untouched).toEqual([render]);
		expect([before, checks]).toEqual([0, 1]);
	});

	it("should save a script.md edited by hand before asking for its approval", async () => {
		// GIVEN a saved script, edited in a text editor since
		const ctx = onMac();
		const post = await seedPost(ctx, "demo", { script: SAVED_SCRIPT });
		const file = join(postDir(ctx, "demo"), "script.md");
		const step = scriptApprovalStep("demo");
		const before = await place(ctx, post, step);
		writeFileSync(file, "The story, better.\n");

		// WHEN its approval is asked for
		const steps = await place(ctx, post, step);

		// THEN saving it comes first, once, then the same two steps
		expect(before.map(({ tool }) => tool)).toEqual(["review_serve", undefined]);
		expect(steps).toEqual([
			expect.objectContaining({ tool: "script_set", args: { post: "demo", file } }),
			...before,
		]);
	});
});
