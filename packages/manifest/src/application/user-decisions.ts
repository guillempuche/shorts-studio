// Checking the user is there before a command records their decision. Every context with a
// decision asks this; review says whether a passkey is enrolled, through PasskeyStatus.

import { join } from "node:path";
import {
	agentStep,
	fail,
	hashOf,
	type NextStep,
	readText,
	typed,
	userStep,
} from "@shorts-studio/kernel";
import { Effect, Context as Services } from "effect";
import { isFinished, type Post } from "../domain/post.ts";
import type { Context } from "./context.ts";
import { pageDeciderFor } from "./page-decider.ts";
import { postDir } from "./post-store.ts";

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

/** The user's decisions, all of which the review page can record, by their command's first two words. */
const PAGE_DECISIONS = [
	"script approve",
	"post review",
	"attempt pick",
	"attempt reject",
	"carousel review",
	"world pick",
] as const;
export type UserDecision = (typeof PAGE_DECISIONS)[number];

/** The decision `command`, such as `post review --post …`, records; undefined when it's none. */
const decisionOf = (command: string): UserDecision | undefined => {
	const words = command.split(" ").slice(0, 2).join(" ");
	return PAGE_DECISIONS.find((decision) => decision === words);
};

/** Whether `command`, such as `post review --post …`, records a decision that is the user's. */
export const isUserDecision = (command: string): boolean => decisionOf(command) !== undefined;

/** A command that records one of the user's decisions. */
type DecisionCommand = `${UserDecision} --${string}`;

/**
 * The step that asks the user for the decision `command` records. Its note says only what it's
 * about, such as what changed: `pageFirst` adds where they make it. A refusal read at a terminal
 * gives the step as it is, with its whole note.
 */
export const decisionStep = (command: DecisionCommand, note?: string): NextStep => {
	const decision = decisionOf(command);
	return { ...userStep(command, note), ...(decision === undefined ? {} : { decision }) };
};

const scriptApprovalCommand = (slug: string): DecisionCommand => `script approve --post ${slug}`;

/** The step that asks the user to approve the post's script; `why` says what changed, if anything. */
export const scriptApprovalStep = (slug: string, why?: string): NextStep =>
	decisionStep(scriptApprovalCommand(slug), why);

/** Whether `step` asks the user to approve a script, in their terminal or on the review page. */
export const isScriptApproval = (step: NextStep): boolean => step.decision === "script approve";

/** Goes with asking for an approval that leads to a paid run: the user hears the price first. */
export const ONCE_PRICED =
	"once you've told them the price (the same command with --dry-run gives it, and spends nothing)";

/** What the user does on the page for each decision, in the step that sends them there. */
const ON_PAGE: Readonly<Record<UserDecision, string>> = {
	"script approve":
		"there they read the script, with any image prompts and reference pictures, and approve it",
	"post review":
		"there the draft plays beside its beats, and they approve it, ask for fixes or reject it",
	"carousel review": "there they see the slides, and approve them, ask for fixes or reject them",
	"world pick": "there the looks are side by side, and they pick one",
	"attempt pick":
		"there the images nobody judged yet are beside the beat's own, and they pick one or reject them",
	"attempt reject":
		"there the images nobody judged yet are beside the beat's own, and they pick one or reject them",
};

/** Where the user decides without the page. A terminal shows no draft, so the step names its file. */
const inTerminal = (post: Post, decision: UserDecision): string => {
	const place = "the user's decision, in their own terminal";
	const choices = "<decision> is approve, fix (with their notes) or reject";
	switch (decision) {
		case "post review":
			return `${place}, once they've watched ${join("<posts>", "mine", post.slug, post.draft?.file ?? "draft.mp4")}: ${choices}`;
		case "carousel review":
			return `${place}, once they've seen the slides: ${choices}`;
		default:
			return place;
	}
};

/**
 * Whether the review page can take a decision here: the settings let it record them, and a passkey
 * or this computer's owner can confirm them. Otherwise it would only send the user back to a
 * terminal. Never over SSH, where its address opens only on the computer far away.
 */
const pageConfirms = (ctx: Context): Effect.Effect<boolean, never, PasskeyStatus> =>
	pageDecisionsOn(ctx) && !ctx.ownerPrompt.overSsh
		? PasskeyStatus.use((passkeys) => passkeys.confirmed(ctx)).pipe(
				Effect.flatMap((confirmed) =>
					confirmed
						? Effect.succeed(true)
						: Effect.map(ctx.ownerPrompt.available, (check) => check.available),
				),
			)
		: Effect.succeed(false);

/** Whether the page offers this decision on `post` as it is, or as it will be once it's due. */
const pageOffers = (post: Post, decision: UserDecision): boolean => {
	if (post.archivedAt !== undefined) return false;
	switch (decision) {
		case "post review":
			return !isFinished(post);
		// It lists no look once one was picked.
		case "world pick":
			return post.lookPicked === undefined;
		default:
			return true;
	}
};

/** What else a step that asks for a decision says. */
interface Said {
	/** What the agent does before it asks: `once you've told them the price`. */
	readonly when?: string | undefined;
	/** What the decision is about, such as what changed. */
	readonly why?: string | undefined;
	/** What the user does on the page, when it isn't the usual. */
	readonly there?: string | undefined;
}

/** `text` behind its separator, or nothing when there's no text. */
const ifSaid = (separator: string, text: string | undefined): string =>
	text === undefined ? "" : `${separator}${text}`;

/** `step` in the user's terminal alone. */
const onlyInTerminal = (
	post: Post,
	step: NextStep,
	decision: UserDecision,
	{ when, why }: Said,
): ReadonlyArray<NextStep> => [
	{ ...step, note: `${inTerminal(post, decision)}${ifSaid(", ", when)}${ifSaid("; ", why)}` },
];

/** `step` on the review page, which the agent opens, or in the user's terminal. */
const onPageOrInTerminal = (
	post: Post,
	step: NextStep,
	decision: UserDecision,
	{ when, why, there = ON_PAGE[decision] }: Said,
): ReadonlyArray<NextStep> => [
	agentStep(
		"review_serve",
		{ post: post.slug },
		{
			decision,
			note: `send the user its address${ifSaid(", ", when)}: ${there}. It's their decision, never yours${ifSaid("; ", why)}`,
		},
	),
	{ ...step, or: true, note: `if they'd rather: ${inTerminal(post, decision)}` },
];

type Script = NonNullable<Post["script"]>;

/**
 * The text in the script's file, and whether it's the one the post saved. `changed` is an edit by
 * hand, or a `script set` that lands between reading the post and its file.
 */
export const scriptTextOf = (ctx: Context, slug: string, script: Script) =>
	readText(join(postDir(ctx, slug), script.file), "Save it again with script set.").pipe(
		Effect.map((text) => ({
			text,
			state: hashOf(text) === script.hash ? ("saved" as const) : ("changed" as const),
		})),
		Effect.orElseSucceed(() => ({ text: "", state: "unreadable" as const })),
	);

/** The step that saves the script's file as it is now; `note` says why. */
export const saveScriptFile = (
	ctx: Context,
	slug: string,
	script: Script,
	note: string,
): NextStep =>
	agentStep("script_set", { post: slug, file: join(postDir(ctx, slug), script.file) }, { note });

/**
 * The step that saves the post's script again when its file isn't the text the post saved. Until
 * then neither the review page nor the terminal approves it.
 */
const saveEditedScript = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const { slug, script } = post;
	if (script === undefined) return undefined;
	const { state } = yield* scriptTextOf(ctx, slug, script);
	switch (state) {
		case "saved":
			return undefined;
		case "changed":
			return saveScriptFile(
				ctx,
				slug,
				script,
				`saves ${script.file} as it is now, since it isn't the saved text`,
			);
		case "unreadable":
			return agentStep(
				"script_set",
				{ post: slug, text: "<script>" },
				{ note: `${script.file} can't be read: save the script again` },
			);
	}
});

/**
 * `steps` of `post` with each decision asked for where the user can make it: the review page first
 * where it offers and confirms it, and the terminal as the other way, or the terminal alone. Only
 * steps that ask for a decision look at the page, since that may start a program.
 */
export const pageFirst = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	steps: ReadonlyArray<NextStep>,
) {
	const decisionAsked = (step: NextStep) => decisionOf(step.decision ?? "");
	if (!steps.some((step) => decisionAsked(step) !== undefined)) return steps;

	const confirms = yield* pageConfirms(ctx);
	const save = steps.some(isScriptApproval) ? yield* saveEditedScript(ctx, post) : undefined;

	return steps.flatMap((step): ReadonlyArray<NextStep> => {
		const decision = decisionAsked(step);
		if (decision === undefined) return [step];
		const place = confirms && pageOffers(post, decision) ? onPageOrInTerminal : onlyInTerminal;
		const placed = place(post, step, decision, { why: step.note });
		return save !== undefined && decision === "script approve" ? [save, ...placed] : placed;
	});
});

/** How a refusal asks the user to approve a script. */
interface ApprovalAsked extends Said {
	/** What they do first, and what they approve: `read it and approve it`. */
	readonly ask: string;
	/** Whether the page offers it. Left out, `pageOffers` says. */
	readonly offered?: boolean;
}

/** The fix and the steps of a refusal that waits for the script's approval. */
const askApproval = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	{ ask, offered = pageOffers(post, "script approve"), ...said }: ApprovalAsked,
) {
	// With no script there's nothing to approve yet: once it's saved, its own steps ask for that.
	if (post.script === undefined) {
		const write = agentStep("script_set", { post: post.slug, text: "<script>" });
		const nextSteps: ReadonlyArray<NextStep> = [write];
		return {
			fix: `Save a script first: ${write.cli}. Then the user reads it and approves it.`,
			nextSteps,
		};
	}

	const save = yield* saveEditedScript(ctx, post);
	const step = scriptApprovalStep(post.slug);
	const onPage = offered && (yield* pageConfirms(ctx));
	const place = onPage ? onPageOrInTerminal : onlyInTerminal;
	const placed = place(post, step, "script approve", said);

	const nextSteps: ReadonlyArray<NextStep> = save === undefined ? placed : [save, ...placed];
	const where = onPage
		? `${ifSaid(", ", said.when)}. Start the review page and send them its address (${placed[0]?.cli}), or they run it in their own terminal`
		: ` in their own terminal${ifSaid(", ", said.when)}`;
	return {
		fix: [
			...(save === undefined ? [] : [`Save the script again first (${save.cli}).`]),
			`Ask the user to ${ask}${where}: ${step.cli}`,
		].join(" "),
		nextSteps,
	};
});

/** The fix and the steps of a run refused until the user approves the script. */
export const askToApprove = (ctx: Context, post: Post, when?: string) =>
	askApproval(ctx, post, { ask: "read it and approve it", when });

/** The same when what's in the way is paid for: its free fetch needs the approval too. */
export const askToApproveBeforeFetching = (ctx: Context, post: Post) =>
	Effect.map(
		askApproval(ctx, post, {
			ask: "read the script and approve it",
			why: "then what's paid for is fetched at no cost",
		}),
		({ fix, nextSteps }) => ({
			fix: `${fix}. Then what's paid for is fetched at no cost.`,
			nextSteps,
		}),
	);

/**
 * How the user approves a script again, once a picture or a voice it was approved with changed.
 * `look` is what they see or hear first, and `when` what they're told before approving.
 */
export const askToApproveAgain = (ctx: Context, post: Post, look: string, when?: string) =>
	askApproval(ctx, post, {
		ask: `${look} and approve the script again`,
		when,
		there:
			"the post's card shows what changed and takes the approval again. They open the card if it's folded: it's there even when the page says nothing waits",
		// Once the video is final, the page doesn't take the approval of an approved script again.
		offered: !isFinished(post),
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
	const orPage =
		isUserDecision(command) && (yield* pageConfirms(ctx))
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
	const answer = yield* ctx.confirmDecision(
		`${command}${notes}\n\nThis ${what}. Confirm only if you ran it yourself.`,
		{ alone: shown.length > 0 },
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
