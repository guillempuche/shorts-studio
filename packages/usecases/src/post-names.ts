// The names a command takes for a post. `post create` puts the date in front of a slug, so
// `demo` stands for `2026-12-08-demo` while that's the only post called demo. After a create that
// failed it may be an older post, so a run that would replace or spend needs the full slug.
//
// A name becomes the full slug here, before the operation runs, because the locks, the ledger, the
// history and the post's brand all go by the folder's name.

import { Slug } from "@shorts-studio/domain/post";
import {
	agentStep,
	cliOf,
	commandPath,
	fail,
	type ShortsError,
	typed,
	userStep,
} from "@shorts-studio/kernel";
import { Array as Arr, Effect, Option, Predicate, Schema } from "effect";
import type { Context } from "./context.ts";
import { isUserDecision } from "./manifest/user-decisions.ts";
import {
	type AnyOperation,
	type Operation,
	type Params,
	type RunMode,
	stepArgs,
} from "./operation.ts";
import { DATED, datedSlugs, postExists, readPost } from "./post-store.ts";

const isSlug = Schema.is(Slug);

/** The operations whose `post` names the new post they make, not one that exists. */
export const MAKES_A_POST: ReadonlySet<string> = new Set(["post_create", "post_fork"]);

/** The parameter that names an existing post: one slug, or several separated by commas. */
const postParam = (op: AnyOperation): string => (MAKES_A_POST.has(op.name) ? "from" : "post");

/** A name given without its date, and the slug of the post it stands for. */
export interface ShortName {
	readonly name: string;
	readonly slug: string;
}

/** A command's input with full slugs, and the names without their date it was given. */
interface Named<I> {
	readonly input: I;
	readonly shortNames: ReadonlyArray<ShortName>;
}

/** "demo is 2026-12-08-demo", as the CLI and MCP say it. */
export const shortNameLine = ({ name, slug }: ShortName): string => `${name} is ${slug}`;

/**
 * The one post called `name` once its date is left out. None when `name` is already a post's slug
 * or `op` knows it as it is, and when no post or several have it: the command then fails on the
 * name as given, listing them.
 */
const fullSlug = Effect.fn("fullSlug")(function* (op: AnyOperation, ctx: Context, name: string) {
	if (!isSlug(name) || DATED.test(name) || postExists(ctx, name)) return Option.none<string>();
	// A folder that can't be listed is the command's own failure to report.
	const slugs = yield* datedSlugs(ctx, name).pipe(Effect.orElseSucceed(() => []));
	if (slugs.length !== 1 || (yield* op.knowsName?.(name, ctx) ?? Effect.succeed(false))) {
		return Option.none<string>();
	}
	return Arr.head(slugs);
});

const namesIn = (op: AnyOperation, input: unknown): ReadonlyArray<string> => {
	const param = postParam(op);
	if (op.params[param] === undefined || !Predicate.hasProperty(input, param)) return [];
	const given = input[param];
	return typeof given === "string" ? given.split(",").map((name) => name.trim()) : [];
};

/** The names without their date that `input` gives for `op`'s posts, with the post each stands for. */
export const shortNamesIn = (
	op: AnyOperation,
	input: unknown,
	ctx: Context,
): Effect.Effect<ReadonlyArray<ShortName>> =>
	Effect.forEach(namesIn(op, input), (name) =>
		Effect.map(
			fullSlug(op, ctx, name),
			Option.map((slug) => ({ name, slug })),
		),
	).pipe(Effect.map(Arr.getSomes));

type Asked = Pick<RunMode, "dryRun" | "confirmed">;

/** A run the user confirmed the cost of: not a dry run, nor a command that never asks for `--yes`. */
const spendsConfirmed = (op: AnyOperation, mode: Asked): boolean =>
	op.spends && op.needsYes !== false && mode.confirmed && !mode.dryRun;

/** Each short name's post, and why the run needs it named in full, for those that do. */
const reasonsFor = (
	op: AnyOperation,
	fullInput: Readonly<Record<string, unknown>>,
	shortNames: ReadonlyArray<ShortName>,
	ctx: Context,
): Effect.Effect<ReadonlyArray<string>> =>
	op.needsFullSlug === undefined
		? Effect.succeed([])
		: Effect.forEach(shortNames, (short) =>
				readPost(ctx, short.slug).pipe(
					Effect.map((post) => Option.fromUndefinedOr(op.needsFullSlug?.(fullInput, post, ctx))),
					// A post that can't be read is the command's own failure to report.
					Effect.orElseSucceed(() => Option.none<string>()),
					Effect.map(Option.map((why) => `${shortNameLine(short)}, and ${why}`)),
				),
			).pipe(Effect.map(Arr.getSomes));

/**
 * Fails when `op` needs the full slug. Spending, removing, replacing work no copy is kept of and
 * recording the user's decision can't be undone, so each names its post in full. `fullInput`
 * already has the full slugs, so the command it suggests can run as it is.
 */
export const refuseShortNames = Effect.fn("refuseShortNames")(function* (
	op: AnyOperation,
	{ input: fullInput, shortNames }: Named<Readonly<Record<string, unknown>>>,
	ctx: Context,
	mode: Asked,
) {
	if (shortNames.length === 0) return;
	const label = commandPath(op.name).join(" ");
	const needsFull = `${label} needs the post's full slug:`;
	const message = `${needsFull} ${shortNames.map(shortNameLine).join(", ")}.`;
	const args = stepArgs(op, fullInput);
	if (isUserDecision(label)) {
		const command = cliOf(op.name, args);
		return yield* fail(
			"needs-approval",
			message,
			`Ask the user to run it in their own terminal: ${typed(command)}`,
			[userStep(command, "the user's decision, in their own terminal")],
		);
	}
	if (spendsConfirmed(op, mode)) {
		const step = agentStep(op.name, { ...args, dryRun: true });
		return yield* fail("usage", message, `See its estimate first: ${step.cli}`, [step]);
	}
	const reasons = yield* reasonsFor(op, fullInput, shortNames, ctx);
	if (!op.hints.destructive && reasons.length === 0) return;
	// An agent's step must be callable over MCP, and a CLI-only command isn't.
	const step =
		op.surface === "cli-only"
			? userStep(cliOf(op.name, args), "in a terminal; an agent that has one may run it")
			: agentStep(op.name, args);
	return yield* fail(
		"usage",
		reasons.length === 0 ? message : `${needsFull} ${reasons.join("; ")}.`,
		`Only if that's the post you mean, run: ${step.cli}`,
		[step],
	);
});

/** `input` with each short name made the full slug, and the names it changed. */
export const resolveNames = <I extends Readonly<Record<string, unknown>>>(
	op: AnyOperation,
	input: I,
	ctx: Context,
): Effect.Effect<Named<I>> =>
	Effect.map(shortNamesIn(op, input, ctx), (shortNames) => {
		if (shortNames.length === 0) return { input, shortNames };
		const slugOf = new Map(shortNames.map(({ name, slug }) => [name, slug]));
		const slugs = namesIn(op, input).map((name) => slugOf.get(name) ?? name);
		return { input: { ...input, [postParam(op)]: Arr.dedupe(slugs).join(",") }, shortNames };
	});

/** `resolveNames`, failing for a run that needs the full slug, with the command to run instead. */
export const fullNames = <I extends Readonly<Record<string, unknown>>>(
	op: AnyOperation,
	input: I,
	ctx: Context,
	mode: Asked,
): Effect.Effect<Named<I>, ShortsError> =>
	Effect.tap(resolveNames(op, input, ctx), (named) => refuseShortNames(op, named, ctx, mode));

/** `operation`, run on the posts its input names, with or without their date. */
export const withPostNames = <P extends Params, O, R>(
	operation: Operation<P, O, R>,
): Operation<P, O, R> => ({
	...operation,
	run: (input, ctx, mode) =>
		Effect.flatMap(fullNames(operation, input, ctx, mode), (named) =>
			operation.run(named.input, ctx, mode),
		),
});

/**
 * What to say when today's date went in front of `name`: whether later commands can leave it out.
 * Asked before the post is made. Undefined when the name had its own date, or when the folder can't
 * be listed: a missing note never fails the post.
 */
export const dateNote = (
	ctx: Context,
	name: string,
	slug: string,
): Effect.Effect<string | undefined> => {
	if (name === slug) return Effect.succeed(undefined);
	const dated = `Today's date went in front, so the post is ${slug}.`;
	return datedSlugs(ctx, name).pipe(
		Effect.map((slugs) => {
			const [other, ...more] = postExists(ctx, name) ? [name, ...slugs] : slugs;
			if (other === undefined) {
				return `${dated} Later commands take ${name} too while no other post has that name, but the full slug is needed to spend, publish, archive, decide, or replace what the post already holds.`;
			}
			const others = more.length === 0 ? other : `${other} and ${more.length} more`;
			return `${dated} Later commands need the full slug, since ${others} ${more.length === 0 ? "has" : "have"} the same name.`;
		}),
		Effect.orElseSucceed(() => undefined),
	);
};
