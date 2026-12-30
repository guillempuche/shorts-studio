// What a spending run does when the caller hasn't confirmed it: `--yes` on the CLI, `yes` over
// MCP. It runs its dry run, so the user sees the estimate, then decides from that dry run. Both
// surfaces use this, so an agent meets the same rule whichever it drives.

import { agentStep, fail, NextStep, type ShortsError } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	type AnyOperation,
	type Operation,
	type Params,
	type RunMode,
	stepArgs,
} from "@shorts-studio/manifest";
import { Effect, Predicate, Schema } from "effect";
import { Budget } from "./ledger.ts";
import { usd } from "./money.ts";

/** Whether a run of `op` stands in a dry run for a confirmation it wasn't given. */
export const needsConfirmation = (
	op: AnyOperation,
	asked: { readonly dryRun: boolean; readonly yes: boolean },
): boolean => op.spends && op.needsYes !== false && !asked.yes && !asked.dryRun;

/**
 * How a run of `op` goes, from what the caller asked: the one place the CLI's flags and MCP's fields
 * become a `RunMode`, so an unapproved post is refused, or priced, the same way on both.
 */
export const runModeOf = (
	op: AnyOperation,
	asked: { readonly dryRun: boolean; readonly yes: boolean },
	via: NonNullable<RunMode["via"]>,
): RunMode => ({
	dryRun: asked.dryRun || needsConfirmation(op, asked),
	// Over MCP, a tool with needsYes false, such as transcription, needs no yes to be confirmed.
	confirmed: asked.yes || (via === "mcp" && op.needsYes === false),
	via,
	// Not `needsConfirmation`'s dry run: standing in for a missing yes, it refuses as the real run does.
	...(asked.dryRun ? { beforeApproval: true as const } : {}),
});

const isBudget = Schema.is(Budget);
const isNextSteps = Schema.is(Schema.Array(NextStep));

/** A spending result's budget, or undefined for one that has none. */
export const budgetOf = (result: unknown): Budget | undefined =>
	Predicate.hasProperty(result, "budget") && isBudget(result.budget) ? result.budget : undefined;

/** A spending result's estimate, or 0 for one that has none. */
export const estimateOf = (result: unknown): number =>
	Predicate.hasProperty(result, "estimateUsd") &&
	Predicate.isNumber(result.estimateUsd) &&
	Number.isFinite(result.estimateUsd)
		? result.estimateUsd
		: 0;

/** Whether a dry run's result says its real run could go ahead; true when it has no budget. */
export const fitsOf = (result: unknown): boolean => budgetOf(result)?.fits !== false;

/** A result's next steps, which an error repeats: an MCP client gets the error alone. */
const nextStepsOf = (result: unknown): ReadonlyArray<NextStep> | undefined =>
	Predicate.hasProperty(result, "nextSteps") && isNextSteps(result.nextSteps)
		? result.nextSteps
		: undefined;

/**
 * The run could go ahead, but wasn't confirmed. `estimateUsd` is what it would spend, for one run
 * or a whole batch. `input` names its posts by their full slugs, as the confirmed run needs, so the
 * fix gives that command whole: the one typed may have had a name without its date. The steps are
 * its dry run's, when it has any.
 */
export const confirmationError = (
	op: AnyOperation,
	label: string,
	input: Readonly<Record<string, unknown>>,
	estimateUsd: number,
	nextSteps?: ReadonlyArray<NextStep>,
): ShortsError => {
	const confirmed = agentStep(op.name, stepArgs(op, input), { yes: true });
	return fail(
		"needs-confirmation",
		`${label} would spend about ${usd(estimateUsd)}; nothing was spent.`,
		`Show the user the estimate; it fits the caps. Once they've seen it, run: ${confirmed.cli}`,
		nextSteps ?? [confirmed],
	);
};

/** The error the real run would fail with, from what stopped its dry run, with its steps. */
export const refusalOf = (budget: Budget, nextSteps?: ReadonlyArray<NextStep>): ShortsError =>
	fail(
		budget.stoppedBy === "settings"
			? "failed"
			: budget.stoppedBy === "missing-key"
				? "missing-key"
				: "over-budget",
		budget.why ?? "The real run can't go ahead; nothing was spent.",
		budget.fix ?? "Run the same command with --dry-run to see what stops it.",
		nextSteps,
	);

/**
 * What the dry run standing in for a missing confirmation leads to. One that can't go ahead fails
 * as the real run would, so the reader learns what stops it, not that confirmation is missing. One
 * that spends nothing, such as fetching saved requests, runs for real: confirming is about
 * spending, and there's none. Any other asks for confirmation.
 */
export const afterDryRun = <R>(
	op: Operation<Params, unknown, R>,
	label: string,
	input: Readonly<Record<string, unknown>>,
	planned: unknown,
	ctx: Context,
	via: RunMode["via"],
) =>
	Effect.gen(function* () {
		const budget = budgetOf(planned);
		if (budget?.fits === false) {
			return { result: planned, error: refusalOf(budget, nextStepsOf(planned)) };
		}
		if (estimateOf(planned) === 0) {
			// Not confirmed: the real run refuses anything that turned out to cost money.
			const mode: RunMode = { dryRun: false, confirmed: false, ...(via ? { via } : {}) };
			return { result: yield* op.run(input, ctx, mode), error: undefined };
		}
		return {
			result: planned,
			error: confirmationError(op, label, input, estimateOf(planned), nextStepsOf(planned)),
		};
	});
