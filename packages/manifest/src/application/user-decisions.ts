// Checking the user is there before a command records their decision. Every context with a
// decision asks this; review says whether a passkey is enrolled, through PasskeyStatus.

import { agentStep, fail, type NextStep, typed, userStep } from "@shorts-studio/kernel";
import { Effect, Context as Services } from "effect";
import { isFinished, type Post } from "../domain/post.ts";
import type { Context } from "./context.ts";
import { pageDeciderFor } from "./page-decider.ts";

/** Whether the user has a confirmed passkey, which review knows and the app provides. */
export class PasskeyStatus extends Services.Service<
	PasskeyStatus,
	{
		/** Whether a confirmed passkey exists, so the page's route is worth naming. */
		confirmed(ctx: Context): Effect.Effect<boolean>;
	}
>()("shorts-studio/PasskeyStatus") {}

/** Whether the review page may record decisions: `review.pageDecisions` in config.json, on by default. */
export const pageDecisionsOn = (ctx: Context): boolean =>
	ctx.config.review?.pageDecisions !== false;

// One string builds the step and recognises it, so a renamed command can't be missed.
const scriptApprovalCommand = (slug: string): string => `script approve --post ${slug}`;

/** The step that asks the user to approve the post's script; `note` says why now. */
export const scriptApprovalStep = (slug: string, note: string): NextStep =>
	userStep(scriptApprovalCommand(slug), note);

/** Goes with asking for an approval that leads to a paid run: the user hears the price first. */
export const ONCE_PRICED =
	"once you've told them the price (the same command with --dry-run gives it, and spends nothing)";

/** The fix and the step of a paid run refused until the user approves the script. */
export const approvalBeforePaying = (
	slug: string,
): { readonly fix: string; readonly nextSteps: ReadonlyArray<NextStep> } => ({
	fix: `Ask the user to read it and approve it in their own terminal, ${ONCE_PRICED}: ${typed(scriptApprovalCommand(slug))}`,
	nextSteps: [
		scriptApprovalStep(slug, `the user's decision, in their own terminal, ${ONCE_PRICED}`),
	],
});

/** The fix and the step when what's in the way is paid for: its free fetch needs the approval too. */
export const approvalBeforeFetching = (
	slug: string,
): { readonly fix: string; readonly nextSteps: ReadonlyArray<NextStep> } => ({
	fix: `Ask the user to read the script and approve it in their own terminal: ${typed(scriptApprovalCommand(slug))}. Then what's paid for is fetched at no cost.`,
	nextSteps: [
		scriptApprovalStep(
			slug,
			"the user's decision, in their own terminal; then what's paid for is fetched at no cost",
		),
	],
});

/**
 * Whether `step` asks the user to approve the script of the post `slug`: in their terminal, or on
 * the review page (`askToApproveAgain`).
 */
export const isScriptApproval = (step: NextStep, slug: string): boolean =>
	step.cli === typed(scriptApprovalCommand(slug)) ||
	(step.tool === "review_serve" && step.args?.["post"] === slug);

/** The user's decisions, all of which the review page can record, by their command's first two words. */
const PAGE_DECISIONS = new Set([
	"script approve",
	"post review",
	"attempt pick",
	"attempt reject",
	"carousel review",
	"world pick",
]);

/** Whether `command`, such as `post review --post …`, records a decision that is the user's. */
export const isUserDecision = (command: string): boolean =>
	PAGE_DECISIONS.has(command.split(" ").slice(0, 2).join(" "));

/**
 * Whether the review page can take `command` instead: it's one of the page's decisions, the page
 * may record them, and something can confirm them there: a passkey, or this computer asking its
 * owner. Without one, the page would only send the user back to a terminal.
 */
const pageRouteOpen = (
	ctx: Context,
	command: string,
): Effect.Effect<boolean, never, PasskeyStatus> =>
	isUserDecision(command) && pageDecisionsOn(ctx)
		? PasskeyStatus.use((passkeys) => passkeys.confirmed(ctx)).pipe(
				Effect.flatMap((confirmed) =>
					confirmed
						? Effect.succeed(true)
						: Effect.map(ctx.ownerPrompt.available, (check) => check.available),
				),
			)
		: Effect.succeed(false);

/**
 * How the user approves a script again, once a picture or a voice it was approved with changed. The
 * review page comes first where it can confirm, since someone who only chats has no terminal; once
 * the video is final, the page asks nothing more about the post, so only the terminal is named.
 * `look` is what they see or hear first, and `when` what they're told before approving.
 */
export const askToApproveAgain = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	look: string,
	when?: string,
) {
	const { slug } = post;
	const command = scriptApprovalCommand(slug);
	const told = when === undefined ? "" : `, ${when}`;
	const inTerminal = scriptApprovalStep(slug, `the user's decision, in their own terminal${told}`);
	if (isFinished(post) || !(yield* pageRouteOpen(ctx, command))) {
		return {
			fix: `Ask the user to ${look} and approve the script again in their own terminal${told}: ${typed(command)}`,
			nextSteps: [inTerminal] as ReadonlyArray<NextStep>,
		};
	}
	const onPage = agentStep(
		"review_serve",
		{ post: slug },
		{
			note: `send the user its address${told}: the post's card shows what changed and takes the approval again. They open the card if it's folded: it's there even when the page says nothing waits. It's their decision, never yours`,
		},
	);
	return {
		fix: `Ask the user to ${look} and approve the script again${told}. Start the review page and send them its address (${onPage.cli}), or they run it in their own terminal: ${typed(command)}`,
		nextSteps: [onPage, { ...inTerminal, or: true }] as ReadonlyArray<NextStep>,
	};
});

/**
 * Fails unless a person is at the terminal and, for a decision, confirms it. Approving a script or
 * a draft is the user's decision. An agent's shell has no terminal, however it writes the command,
 * and one that opens a pseudo-terminal may still carry its agent's marker; past both, the person
 * is asked once more, in a system dialog where there is one (`Context.confirmDecision`).
 */
export const requireUser = Effect.fnUntraced(function* (
	ctx: Context,
	command: string,
	/** What the command does that only the user may start, as the refusal says it. */
	what = "records the user's decision",
	/** Whether to ask the person to confirm: decisions do; serving the review page doesn't. */
	{ ask = true }: { readonly ask?: boolean } = {},
) {
	const theirs = [userStep(command, "the user's decision, in their own terminal")];
	// The review page runs a decision only once a passkey signed it, or the Mac's owner said yes, for
	// this command and post.
	const page = pageDeciderFor(ctx, command);
	if (page !== undefined) {
		if (page !== false) return;
		return yield* fail(
			"needs-approval",
			`${command} ${what}, and the review page's signature wasn't for it.`,
			`Confirm it on the review page again, or ask the user to run it in their own terminal: ${typed(command)}`,
			theirs,
		);
	}
	if (ctx.agentShell === undefined && ctx.interactive) {
		if (ask) yield* confirmByUser(ctx, command, what);
		return;
	}
	const orPage = (yield* pageRouteOpen(ctx, command))
		? ", or to decide on the review page: start review serve and send them its address"
		: "";
	if (ctx.agentShell !== undefined) {
		return yield* fail(
			"needs-approval",
			`${command} ${what}, and this runs in an agent's shell (${ctx.agentShell} is set).`,
			`Ask the user to run it in their own terminal, outside the agent: ${typed(command)}${orPage}`,
			theirs,
		);
	}
	return yield* fail(
		"needs-approval",
		`${command} ${what}, and no one is at a terminal.`,
		`Ask the user to run it in their own terminal: ${typed(command)}${orPage}`,
		theirs,
	);
});

/**
 * Asks the person to confirm `command` before it records their decision, showing `shown`, such
 * as the notes it takes in, so what they confirm is what gets recorded. A decision that has input
 * to check or notes to list calls this once those are done, after `requireUser(…, { ask: false })`.
 */
export const confirmByUser = Effect.fnUntraced(function* (
	ctx: Context,
	command: string,
	what = "records the user's decision",
	shown: ReadonlyArray<string> = [],
) {
	// On the page, the passkey or the Mac's own window was the confirmation, over a summary that
	// listed the notes.
	if (pageDeciderFor(ctx, command)) return;
	const notes = shown.length === 0 ? "" : `\n\nIt takes in:\n${shown.join("\n")}`;
	const answer = yield* Effect.promise(() =>
		ctx.confirmDecision(
			`${command}${notes}\n\nThis ${what}. Confirm only if you ran it yourself.`,
			{ alone: shown.length > 0 },
		),
	);
	if (answer === "yes") return;
	return yield* fail(
		"needs-approval",
		`${command} wasn't confirmed, so nothing was recorded.`,
		`Run it again in your own terminal and confirm it: ${typed(command)}`,
		[userStep(command, "the user's decision, in their own terminal")],
	);
});

/**
 * The refusal when what the user was asked about changed before their answer could be recorded:
 * what `changed` and how to `look` at it now, each the start of a sentence this finishes, and the
 * `command` that asks them again.
 */
export const changedWhileAsked = ({
	changed,
	look,
	command,
}: {
	readonly changed: string;
	readonly look: string;
	readonly command: string;
}) =>
	fail(
		"stale",
		`${changed} while you were asked, so nothing was recorded.`,
		`${look}, then decide again: ${typed(command)}`,
		[userStep(command, "the user's decision, once they've seen what changed")],
	);
