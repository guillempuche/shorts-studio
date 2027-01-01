// The CLI: one `noun verb` command per operation, plus `doctor` and `mcp serve`.
//
// Output rules (docs/architecture.md#agent-interface): results go to stdout, as text, or as one
// JSON object with `--json`. Progress and diagnostics go to stderr. A failure prints its fix
// and sets the exit code from the error's code.
//
// On the CLI, commands that act on one existing post can also run on several (`--post a,b`,
// `--day`, `--in-stage`). MCP tools stay single-post: an agent loops instead, and each tool
// keeps one input shape and one output shape.

import {
	cliOf,
	commandPath,
	daysNow,
	type ErrorCode,
	fail,
	flagName,
	isDay,
	reportOf,
	type ShortsError,
} from "@shorts-studio/kernel";
import {
	type Context,
	MAKES_A_POST,
	p,
	readPosts,
	refuseShortNames,
	resolveNames,
	type SettingsIssue,
	Stage,
	settingsIssueLine,
	shortNameLine,
	stageOf,
	stepArgs,
} from "@shorts-studio/manifest";
import {
	afterDryRun,
	confirmationError,
	estimateOf,
	fitsOf,
	needsConfirmation,
	runModeOf,
} from "@shorts-studio/usecases/confirm";
import { brandList } from "@shorts-studio/usecases/operations/brand";
import { configCheck, configShow } from "@shorts-studio/usecases/operations/config";
import type { AppOperation } from "@shorts-studio/usecases/operations/index";
import { contextForInput } from "@shorts-studio/usecases/post-brand";
import { Console, Deferred, Effect, Exit, Layer, Option, Result, Schema } from "effect";
import {
	CliConfig,
	type CliError,
	CliOutput,
	Command,
	Flag,
	GlobalFlag,
	TerminalCapabilities,
} from "effect/cli";

export const OUTPUT_VERSION = 1;

const sharedFlags = {
	json: Flag.Boolean("json").pipe(
		Flag.withDescription("Print one JSON object on stdout (diagnostics stay on stderr)"),
		Flag.withDefault(false),
	),
	dryRun: Flag.Boolean("dry-run").pipe(
		Flag.withDescription("Spending commands only: show the plan and estimated cost; spend nothing"),
		Flag.withDefault(false),
	),
	yes: Flag.Boolean("yes").pipe(
		Flag.withDescription("Confirm a step that spends money"),
		Flag.withDefault(false),
	),
};

export const root = Command.make("shorts-studio").pipe(
	Command.withSharedFlags(sharedFlags),
	Command.withDescription(
		"Turn audio into vertical short videos with AI images, word-timed captions and FFmpeg.",
	),
);

/** The one object `--json` prints for a run: what it gave, and its error if it failed. */
const envelope = (
	command: string,
	fields: Readonly<Record<string, unknown>>,
	error: ShortsError | undefined,
) =>
	JSON.stringify({
		ok: error === undefined,
		outputVersion: OUTPUT_VERSION,
		command,
		...fields,
		...(error === undefined ? {} : { error: reportOf(error) }),
	});

export const textError = (error: ShortsError) => `✗ ${error.message}\n  → ${error.fix}`;

const FALSE_WORDS = new Set(["false", "0", "n", "no", "off"]);

/**
 * Whether the arguments ask for `--json`, in every form effect/cli reads as on: `--json`,
 * `--json=yes`, `--json true`. Read from the raw arguments, because a command called wrong stops
 * before its flags are parsed. A `--json=` value that's neither yes nor no, such as `maybe`, is a
 * usage error, which then comes out as JSON too.
 */
export const jsonRequested = (argv: ReadonlyArray<string>): boolean => {
	let json = false;
	argv.forEach((arg, i) => {
		if (arg === "--json") json = !FALSE_WORDS.has(argv[i + 1] ?? "");
		else if (arg.startsWith("--json=")) json = !FALSE_WORDS.has(arg.slice("--json=".length));
		else if (arg === "--no-json") json = false;
	});
	return json;
};

/** The usage error a command called wrong prints with `--json`, for `commandPath`. */
const usageEnvelope = (commandPath: ReadonlyArray<string>, message: string, hint?: string) =>
	envelope(
		// Without the program name, like `command` in every other object.
		commandPath.slice(1).join(" "),
		{},
		fail("usage", message, hint ?? `See what it takes with: ${commandPath.join(" ")} --help`),
	);

/**
 * The flag meant, for the mix-ups the CLI can't tell apart by itself: `--stage` filters
 * `post list`, while `--in-stage` picks posts for every other command; and several posts go in
 * one `--post`, separated by commas.
 */
export const usageHint = (errors: ReadonlyArray<CliError.CliError>): string | undefined => {
	for (const error of errors) {
		const option = "option" in error ? String(error.option).replace(/^-+/, "") : undefined;
		if (error._tag === "UnrecognizedOption" && option === "stage") {
			return "--stage is post list's; a command that runs on several posts picks them with --in-stage <stage>.";
		}
		if (error._tag === "UnrecognizedOption" && option === "in-stage") {
			return "--in-stage picks posts for a command that runs on several; post list shows a stage's posts with --stage <stage>.";
		}
		if ((error._tag === "DuplicateOption" || error._tag === "InvalidValue") && option === "post") {
			return "Give several posts in one --post, separated by commas: --post a,b.";
		}
	}
	return undefined;
};

/**
 * Where to start: the one place this wording lives. The doc is a full address because the
 * released binary has no repository beside it.
 */
export const startHere = (canColor: boolean): string =>
	[
		// Bold like effect/cli's own headings.
		canColor ? "\x1b[1mSTART HERE\x1b[0m" : "START HERE",
		"  shorts-studio doctor                       until it ends with Ready.",
		"  shorts-studio post create --post <slug>    makes a post, prints its full slug",
		"  shorts-studio post show --post <slug>      where it stands and its next step",
		"  Agents: shorts-studio mcp serve, or the make-shorts skill",
		"  Setup: https://github.com/guillempuche/shorts-studio/blob/main/docs/getting-started.md",
	].join("\n");

/**
 * effect/cli's own output, with the top-level help ending in where to start. A command's own help
 * (path longer than the root) and a usage error (another event) stay as they are.
 */
const presentWithStartHere = (event: CliOutput.Presenter.Event) =>
	CliOutput.defaultPresenter.present(event).pipe(
		Effect.andThen(
			event._tag === "Help" && event.commandPath.length === 1
				? Effect.gen(function* () {
						const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;
						yield* Console.log(`\n${startHere(canColor)}`);
					})
				: Effect.void,
		),
	);

/**
 * How the CLI presents what effect/cli itself prints. With `--json`, a command called wrong prints
 * the one error object, instead of its help: stdout must hold exactly one JSON object. So do a
 * group of commands given no command (`post`) and `--version`. Help asked for with `--help` stays
 * text, and `--wizard`, which asks questions, isn't offered. Without `--json`, a usage error
 * still names the flag meant, when it's a known mix-up. Either way, the top-level help ends with
 * where to start.
 */
export const cliOutput = (argv: ReadonlyArray<string>): Layer.Layer<never> =>
	jsonRequested(argv)
		? Layer.merge(
				CliOutput.layerPresenter({
					present: (event) => {
						if (event._tag === "InvalidInvocation") {
							return Console.log(
								usageEnvelope(
									event.commandPath,
									event.errors.map((error) => error.message).join(" "),
									usageHint(event.errors),
								),
							);
						}
						if (event._tag === "Help" && event.reason === "Implicit") {
							return Console.log(
								usageEnvelope(
									event.commandPath,
									`"${event.commandPath.join(" ")}" needs one of its commands.`,
								),
							);
						}
						if (event._tag === "Version") {
							return Console.log(
								JSON.stringify({
									ok: true,
									outputVersion: OUTPUT_VERSION,
									command: "version",
									result: { version: event.version },
								}),
							);
						}
						return presentWithStartHere(event);
					},
				}),
				CliConfig.layer({
					builtIns: GlobalFlag.BuiltIns.filter((flag) => flag !== GlobalFlag.Wizard),
				}),
			)
		: CliOutput.layerPresenter({
				present: (event) => {
					const hint = event._tag === "InvalidInvocation" ? usageHint(event.errors) : undefined;
					return presentWithStartHere(event).pipe(
						Effect.andThen(hint === undefined ? Effect.void : Console.error(`→ ${hint}`)),
					);
				},
			});

/** The flags that pick several posts, replacing a single required `--post`. */
export const batchFlags = {
	post: p.optional(p.string("Post slug, or several separated by commas")).flag("post"),
	inStage: p.optional(p.literals(Stage.literals, "Every post at this stage")).flag("in-stage"),
	day: p.optional(p.string("Every post created that day: today or YYYY-MM-DD")).flag("day"),
};

/**
 * How many posts a batch runs at once. Only on commands that never ask the user, so not on the
 * user's own decisions, which are CLI-only.
 */
export const parallelFlag = {
	parallel: p
		.optional(p.int("Run on up to this many posts at once (default 1, one after another)"))
		.flag("parallel"),
};

/**
 * Whether every run of `op` takes a value that belongs to one post: a required one, or every
 * parameter but `post` being one, as script set's text or file.
 */
const onlyOnePost = (op: AppOperation): boolean => {
	const perPost = op.perPost ?? [];
	const others = Object.keys(op.params).filter((key) => key !== "post");
	return (
		perPost.some((key) => op.params[key]?.optional !== true) ||
		(others.length > 0 && others.every((key) => perPost.includes(key)))
	);
};

/** A command acting on one existing post (a required `post`) can run on several. */
export const isBatchable = (op: AppOperation): boolean =>
	op.params["post"] !== undefined &&
	op.params["post"].optional !== true &&
	!MAKES_A_POST.has(op.name);

export interface Selection {
	readonly post?: string | undefined;
	readonly parallel?: number | undefined;
	readonly inStage?: typeof Stage.Type | undefined;
	readonly day?: string | undefined;
}

/** The posts `--post` names, each once: a post named twice runs once, as two runs would only wait for each other. */
export const slugsOf = (post: string | undefined): ReadonlyArray<string> => [
	...new Set(
		(post ?? "")
			.split(",")
			.map((slug) => slug.trim())
			.filter(Boolean),
	),
];

/**
 * Refuses a run on several posts given a value that belongs to one (`Operation.perPost`), such
 * as a script or a beat number, before any post is read. Picking posts by day or stage counts as
 * several even when one matches: the post wasn't named.
 */
export const refusePerPost = (
	op: AppOperation,
	input: Readonly<Record<string, unknown>> & Selection,
	label: string,
) => {
	const given = (op.perPost ?? []).filter(
		(key) => input[key] !== undefined && input[key] !== false,
	);
	const byGroup = input.inStage !== undefined || input.day !== undefined;
	// --post with --day is its own mistake, which selectPosts names.
	if (input.post !== undefined && byGroup) return Effect.void;
	const several = byGroup || slugsOf(input.post).length > 1;
	if (given.length === 0 || !several) return Effect.void;

	const flags = given.map((key) => `--${flagName(key)}`).join(", ");
	return fail(
		"usage",
		`${flags} ${given.length === 1 ? "is" : "are"} one post's, so ${label} can't run on several posts with ${given.length === 1 ? "it" : "them"}.`,
		`Name the post with --post <slug>, and run ${label} once for each post.`,
	);
};

/**
 * The posts a batch selection names; one slug means a normal single run. Posts go by `--post`,
 * or by `--day` and `--in-stage`, never both ways at once.
 */
export const selectPosts = Effect.fn("selectPosts")(function* (ctx: Context, input: Selection) {
	const byGroup = input.inStage !== undefined || input.day !== undefined;
	if (input.post !== undefined && byGroup) {
		return yield* fail(
			"usage",
			"--post names posts, and --day and --in-stage pick them; both were given.",
			"Pick posts by --post <slug> (several separated by commas), or by --day and --in-stage.",
		);
	}
	if (!byGroup) {
		const slugs = slugsOf(input.post);
		if (slugs.length > 0) return slugs;
		return yield* fail(
			"usage",
			"No post given.",
			"Pass --post <slug> (or several, comma-separated), --day or --in-stage.",
		);
	}
	const { slugs, leftOut } = yield* postsMatching(ctx, input);
	yield* Effect.forEach(
		leftOut,
		({ slug, error }) => Console.error(`! ${slug} left out, since it can't be read: ${error.fix}`),
		{ discard: true },
	);
	if (slugs.length > 0) return slugs;
	return yield* fail("not-found", "No posts match.", "Check the selection with: post list");
});

/**
 * The posts `--day` and `--in-stage` pick now, newest first; none is no failure. Archived posts
 * are left out unless the stage asks for them, and so, by stage, are posts that can't be read
 * (`leftOut`), since they have no stage.
 */
export const postsMatching = Effect.fn("postsMatching")(function* (
	ctx: Context,
	input: Pick<Selection, "day" | "inStage">,
) {
	const day = input.day === "today" ? daysNow(ctx).today : input.day;
	if (day !== undefined && !isDay(day)) {
		return yield* fail(
			"usage",
			`"${input.day}" isn't a day that exists.`,
			"Use today or a date written YYYY-MM-DD.",
		);
	}
	// By folder, the name commands take, even when a post.json was copied from another post.
	const { posts, unreadable } = yield* readPosts(ctx);
	const onDay = (slug: string) => day === undefined || slug.startsWith(day);
	// Archived posts no longer change, so a selection leaves them out unless it asks for them.
	const matching = posts
		.filter(({ slug }) => onDay(slug))
		.filter(({ post }) =>
			input.inStage === undefined ? stageOf(post) !== "archived" : stageOf(post) === input.inStage,
		)
		.map(({ slug }) => slug);
	// A post that can't be read has no stage. By day alone it still runs, so it fails as that
	// post's own result; by stage it can't match, so it's named here and left out.
	const broken = unreadable.filter(({ slug }) => onDay(slug));
	// Newest first, as listSlugs gives them, with the unreadable posts back in their place.
	return {
		slugs: [
			...matching,
			...(input.inStage === undefined ? broken.map(({ slug }) => slug) : []),
		].sort((a, b) => b.localeCompare(a)),
		leftOut: input.inStage === undefined ? [] : broken,
	};
});

/**
 * What an interrupted run fails with: the command to run again. A command that saves its requests
 * picks them up without paying again, as long as `--reroll` doesn't pick new seeds; any other paid
 * call cut off stays counted.
 */
const interruptedError = (op: AppOperation, label: string) => {
	const again = `Run the same ${label} command again to pick up where it stopped.`;
	const paid =
		op.params["reroll"] !== undefined
			? " Requests already sent are saved and fetched without paying again; leave out --reroll."
			: op.spends
				? " A paid call it cut off stays counted, since the provider may have billed it."
				: "";
	return fail("interrupted", `${label} was interrupted.`, `${again}${paid}`);
};

/**
 * The code a batch with failed posts fails with: the one they share, else the one that waits on
 * the user, a cap before an approval, else `failed`. Not the highest exit code: a `usage` error
 * in one post would outrank everything, though the batch itself wasn't called wrong.
 */
export const batchCode = (codes: ReadonlyArray<ErrorCode>): ErrorCode => {
	const [first] = codes;
	if (first !== undefined && codes.every((code) => code === first)) return first;
	if (codes.includes("over-budget")) return "over-budget";
	if (codes.includes("needs-approval")) return "needs-approval";
	return "failed";
};

/**
 * The batch's own error. Its fix names the failed posts: for the user to see to, when they
 * wait on a cap or an approval; else to fix and run again, by `again`, the same command on just
 * those posts.
 */
export const batchError = (
	failures: ReadonlyArray<{ readonly post: string; readonly code: ErrorCode }>,
	total: number,
	again: (posts: ReadonlyArray<string>) => string,
): ShortsError => {
	const code = batchCode(failures.map((failure) => failure.code));
	const waitsOnUser = (failure: { readonly code: ErrorCode }) =>
		failure.code === "over-budget" || failure.code === "needs-approval";
	const waiting = failures.filter(waitsOnUser).map((failure) => failure.post);
	const toRetry = failures
		.filter((failure) => !waitsOnUser(failure))
		.map((failure) => failure.post);
	return fail(
		code,
		`${failures.length} of ${total} posts failed.`,
		[
			...(waiting.length === 0
				? []
				: [
						`${waiting.join(", ")} wait on the user: each post's own fix, listed with it, says what to ask them.`,
					]),
			...(toRetry.length === 0
				? []
				: [
						`Follow each post's fix, listed with it, then run the command on just ${toRetry.length === 1 ? "that post" : "those posts"}: ${again(toRetry)}`,
					]),
		].join(" "),
	);
};

/** The command that ran, on `posts` only, with the same flags. */
const againFor =
	(op: AppOperation, input: Readonly<Record<string, unknown>>, shared: SharedFlags) =>
	(posts: ReadonlyArray<string>): string => {
		const args = stepArgs(op, { ...input, post: posts.join(",") });
		return cliOf(op.name, { ...args, dryRun: shared.dryRun, yes: shared.yes });
	};

/** A batch as it runs: its posts, each one's outcome once it's done, and how many have printed. */
interface BatchProgress {
	posts: ReadonlyArray<string> | undefined;
	readonly outcomes: Array<Result.Result<unknown, ShortsError> | undefined>;
	printed: number;
}

/**
 * One post's outcome: its heading and result in one write, so posts printing at once can't
 * interleave on stdout. A failure goes to stderr after its heading; undefined is a post that
 * Ctrl-C stopped before it finished.
 */
const printOutcome = (
	post: string,
	outcome: Result.Result<unknown, ShortsError> | undefined,
	render: (result: unknown) => string,
) =>
	outcome !== undefined && Result.isSuccess(outcome)
		? Console.log(`── ${post}\n${render(outcome.success)}`)
		: Console.log(`── ${post}`).pipe(
				Effect.andThen(
					Console.error(
						outcome === undefined
							? "✗ Interrupted before it finished."
							: textError(outcome.failure),
					),
				),
			);

/**
 * Prints every finished post whose earlier posts have all printed, in the selection's order. Once
 * interrupted (`includeUnfinished`), it prints every post left, the ones still running as
 * interrupted.
 */
const printInOrder = (
	batch: BatchProgress,
	render: (result: unknown) => string,
	includeUnfinished = false,
) =>
	Effect.suspend(() => {
		const posts = batch.posts ?? [];
		const ready: Array<number> = [];
		// Advanced before printing, so two posts finishing together can't print one twice.
		while (batch.printed < posts.length) {
			if (batch.outcomes[batch.printed] === undefined && !includeUnfinished) break;
			ready.push(batch.printed);
			batch.printed++;
		}
		return Effect.forEach(
			ready,
			(i) => printOutcome(posts[i] as string, batch.outcomes[i], render),
			{ discard: true },
		);
	});

/** What `--json` prints for an interrupted batch: each post's result, or that it was stopped. */
const interruptedFields = (
	batch: BatchProgress,
	encode: (result: unknown) => unknown,
	interrupted: ShortsError,
): Readonly<Record<string, unknown>> =>
	batch.posts === undefined
		? {}
		: {
				results: batch.posts.map((post, i) => {
					const outcome = batch.outcomes[i];
					if (outcome === undefined) return { post, ok: false, error: reportOf(interrupted) };
					return Result.isSuccess(outcome)
						? { post, ok: true, result: encode(outcome.success) }
						: { post, ok: false, error: reportOf(outcome.failure) };
				}),
			};

interface SharedFlags {
	readonly json: boolean;
	readonly dryRun: boolean;
	readonly yes: boolean;
}

/**
 * One operation as a command, under `name` when it's a top-level alias. An operation on one post
 * also takes the batch flags, and `--parallel` when it never asks the user.
 */
const leaf = (op: AppOperation, ctx: Context, name?: string) => {
	// What the user typed, so `doctor` reports itself as `doctor` here and in a usage error.
	const label = name ?? commandPath(op.name).join(" ");
	const batchable = isBatchable(op);
	const flags: Record<string, Flag.Flag<unknown>> = {};
	for (const [key, param] of Object.entries(op.params)) flags[key] = param.flag(flagName(key));
	if (batchable) Object.assign(flags, batchFlags);
	// A command that always takes one post's value, such as script set's text, runs on one post.
	if (batchable && onlyOnePost(op)) flags["post"] = p.optional(p.string("Post slug")).flag("post");
	if (batchable && op.surface === "cli-and-mcp") Object.assign(flags, parallelFlag);
	const encode = Schema.encodeUnknownSync(Schema.toCodecJson(op.output));
	const render = (result: unknown) =>
		op.render ? op.render(result) : JSON.stringify(encode(result), null, 2);

	/**
	 * Runs the command on its post or posts. Text results print as each finishes; it returns what
	 * `--json` prints, built only when asked for, and the error the command ends with, if any.
	 */
	const attempt = Effect.fnUntraced(function* (
		typed: Record<string, unknown> & Selection,
		shared: SharedFlags,
		batch: BatchProgress,
	) {
		if (shared.dryRun && !op.spends) {
			return yield* fail(
				"usage",
				`${label} spends nothing, so it has no dry run.`,
				"Run it without --dry-run; only spending commands such as image generate take it.",
			);
		}
		// Without --yes a spending command still runs as a dry run, so the user sees the estimate.
		// With --json, it goes in the one object stdout holds, with the error that follows. A
		// command with `needsYes: false` runs for real without --yes.
		const unconfirmedRun = needsConfirmation(op, shared);
		const mode = runModeOf(op, shared, "cli");
		// Before the posts are counted and picked, so one named both ways runs once, and a command
		// that needs full slugs refuses the whole batch before any post runs.
		const named = yield* resolveNames(op, typed, ctx);
		const { input, shortNames } = named;
		if (batchable) yield* refusePerPost(op, input, label);
		yield* refuseShortNames(op, named, ctx, mode);
		yield* Effect.forEach(shortNames, (short) => Console.error(`→ ${shortNameLine(short)}`), {
			discard: true,
		});
		const posts = batchable ? yield* selectPosts(ctx, input) : undefined;
		if (!SHOWS_SETTINGS.has(op.name)) {
			yield* warnBrands(op.name, ctx, posts?.map((post) => ({ ...input, post })) ?? [input]);
		}

		/** A dry run standing in for a missing --yes goes on as `afterDryRun` says; any other run is done. */
		const afterRun = (
			postInput: Record<string, unknown>,
			planned: unknown,
			runCtx: Context = ctx,
		) =>
			unconfirmedRun
				? afterDryRun(op, label, postInput, planned, runCtx, "cli")
				: Effect.succeed({ result: planned, error: undefined as ShortsError | undefined });

		if (input.parallel !== undefined && input.parallel < 1) {
			return yield* fail(
				"usage",
				`--parallel ${input.parallel} runs nothing.`,
				"Give --parallel 1 or more, or leave it out to run one post after another.",
			);
		}
		if (posts === undefined || posts.length === 1) {
			const single = posts === undefined ? input : { ...input, post: posts[0] };
			const { result, error } = yield* afterRun(single, yield* op.run(single, ctx, mode));
			if (!shared.json) yield* Console.log(render(result));
			return {
				// The full slug, as each of a batch's results has it.
				fields: () => ({
					...(posts === undefined ? {} : { post: posts[0] }),
					result: encode(result),
				}),
				error,
			};
		}

		// Each post prints as soon as every post before it has, so the output keeps the selection's
		// order, and a failure doesn't stop the rest. A dry run counts what it planned for earlier
		// posts, so their budgets add up as one run: it goes one post after another.
		const concurrency = mode.dryRun ? 1 : (input.parallel ?? 1);
		if (mode.dryRun && (input.parallel ?? 1) > 1) {
			yield* Console.error(
				shared.dryRun
					? "! A dry run goes one post at a time, since each post's budget counts the posts before it."
					: `! Without --yes, ${label} runs its dry run first, one post at a time, since each post's budget counts the posts before it. With --yes, it runs ${input.parallel} posts at once.`,
			);
		}
		batch.posts = posts;
		const decisions =
			op.surface === "cli-only"
				? yield* askOnce(ctx, againFor(op, input, shared)(posts), posts.length)
				: undefined;
		let plannedUsd = 0;
		let unconfirmed = 0;
		const results = yield* Effect.forEach(
			posts,
			(post, i) => {
				// Every log line says which post it's about, since posts may run at once.
				const postCtx: Context = {
					...(decisions?.[i]?.ctx ?? ctx),
					log: (line) => ctx.log(`${post}: ${line}`),
				};
				return op.run({ ...input, post }, postCtx, { ...mode, plannedUsd }).pipe(
					Effect.tap((planned) =>
						Effect.sync(() => {
							// A post past a cap won't spend, so it doesn't count. One that waits only for the
							// user's approval does: the total is what all of them would cost.
							if (mode.dryRun && fitsOf(planned)) plannedUsd += estimateOf(planned);
						}),
					),
					Effect.flatMap((planned) => afterRun({ ...input, post }, planned, postCtx)),
					Effect.flatMap(({ result, error }) => {
						if (error === undefined) return Effect.succeed(result);
						if (error.code !== "needs-confirmation") return Effect.fail(error);
						// Not this post's failure: the batch asks for --yes once, after the last post.
						unconfirmed++;
						return Effect.succeed(result);
					}),
					Effect.result,
					Effect.tap((outcome) => {
						batch.outcomes[i] = outcome;
						return shared.json ? Effect.void : printInOrder(batch, render);
					}),
					Effect.map((outcome) => ({ post, outcome })),
					Effect.onExit((exit) => decisions?.[i]?.ended(Exit.asVoid(exit)) ?? Effect.void),
				);
			},
			// Decisions all start at once, since their one question waits for every post.
			{ concurrency: decisions === undefined ? concurrency : "unbounded" },
		);
		const failures = results.flatMap(({ post, outcome }) =>
			Result.isFailure(outcome) ? [{ post, code: outcome.failure.code }] : [],
		);
		return {
			fields: () => ({
				results: results.map(({ post, outcome }) =>
					Result.isSuccess(outcome)
						? { post, ok: true, result: encode(outcome.success) }
						: { post, ok: false, error: reportOf(outcome.failure) },
				),
			}),
			error:
				unconfirmed > 0
					? confirmationError(op, label, { ...input, post: posts.join(",") }, plannedUsd)
					: failures.length === 0
						? undefined
						: batchError(failures, posts.length, againFor(op, input, shared)),
		};
	});

	/** The one place a run's outcome is printed: one JSON object, or the error on stderr. */
	const report = (
		shared: SharedFlags,
		fields: () => Readonly<Record<string, unknown>>,
		error: ShortsError | undefined,
	) =>
		shared.json
			? Console.log(envelope(label, fields(), error))
			: error === undefined
				? Effect.void
				: Console.error(textError(error));

	return Command.make(
		name ?? commandPath(op.name)[1],
		flags,
		Effect.fn(label)(function* (raw) {
			const shared = yield* root;
			if (!SHOWS_SETTINGS.has(op.name))
				yield* warnIssues(ctx.settingsIssues.filter((issue) => !isBrandIssue(issue)));
			const batch: BatchProgress = { posts: undefined, outcomes: [], printed: 0 };
			const { fields, error } = yield* attempt(
				raw as Record<string, unknown> & Selection,
				shared,
				batch,
			).pipe(
				Effect.catch((error) => Effect.succeed({ fields: () => ({}), error })),
				// Ctrl-C still prints the one object `--json` promises, with the posts that finished.
				// The run stays interrupted, so it exits 130, whatever the other posts did.
				Effect.onInterrupt(() => {
					const interrupted = interruptedError(op, label);
					return (shared.json ? Effect.void : printInOrder(batch, render, true)).pipe(
						Effect.andThen(
							report(shared, () => interruptedFields(batch, encode, interrupted), interrupted),
						),
					);
				}),
			);
			yield* report(shared, fields, error);
			if (error !== undefined) return yield* error;
			if (op.keepsRunning) return yield* Effect.never;
		}),
	).pipe(Command.withDescription(op.description));
};

/**
 * The user's decision on several posts asks the person once, with the command naming them all and
 * its flags, rather than once a post: their one answer stands for every post of the run. It asks
 * only when every post is at its question or has failed, so an operation that reads before it asks
 * can tell that its post changed meanwhile. Then the posts go one at a time, in order. Gives what
 * each post runs in, and what to call with how it ended.
 */
const askOnce = Effect.fnUntraced(function* (ctx: Context, command: string, postCount: number) {
	const turns = yield* Effect.replicateEffect(
		Effect.all({
			/** The post is at its question, or ended without one. */
			ready: Deferred.make<void>(),
			ended: Deferred.make<void>(),
		}),
		postCount,
	);
	const batchAnswer = yield* Effect.cached(
		ctx.confirmDecision(
			`${command}\n\nThis records your decision on each of these ${postCount} posts. Confirm only if you ran it yourself.`,
		),
	);

	return turns.map(({ ready, ended }, i) => ({
		/** What this post runs in. */
		ctx: {
			...ctx,
			confirmDecision: (question, options) =>
				Effect.gen(function* () {
					yield* Deferred.succeed(ready, undefined);
					yield* Effect.forEach(turns, (turn) => Deferred.await(turn.ready));
					yield* Effect.forEach(turns.slice(0, i), (turn) => Deferred.await(turn.ended));
					// A post whose question shows its own notes is asked on its own: the batch's answer
					// didn't see them.
					return yield* options?.alone ? ctx.confirmDecision(question, options) : batchAnswer;
				}),
		} satisfies Context,
		/** Lets the next post go on or, when Ctrl-C stopped this one, stops those waiting for it. */
		ended: (exit: Exit.Exit<void>) =>
			Effect.andThen(Deferred.done(ready, exit), Deferred.done(ended, exit)),
	}));
});

/** Commands that list the settings' problems themselves, so a warning would say it twice. */
const SHOWS_SETTINGS = new Set([configCheck.name, configShow.name, brandList.name]);

/**
 * Names, on stderr, each setting that couldn't be used, once even when a batch's runs share it.
 * Its default applies, so a command that runs anyway, such as `budget show`, may show the default
 * caps rather than the user's.
 */
const warnIssues = (issues: ReadonlyArray<SettingsIssue>) =>
	Effect.forEach(
		new Set(issues.map(settingsIssueLine)),
		(line) => Console.error(`! A setting can't be used, so its default applies: ${line}`),
		{ discard: true },
	);

/** An issue in brand.json, a profile or a `SHORTS_BRAND_*` variable: it depends on the run's post. */
const isBrandIssue = (issue: SettingsIssue): boolean => issue.risk === "brand";

/**
 * The brand's issues for these runs, once each: brand.json's on runs that use it, a profile's on
 * its posts' runs. Known only once the posts are, so they follow the other settings' warnings.
 * `SHORTS_BRAND_*` variables are named too when a post uses a profile, since they don't change it.
 */
const warnBrands = Effect.fnUntraced(function* (
	operation: string,
	ctx: Context,
	inputs: ReadonlyArray<unknown>,
) {
	// A run whose brand can't be worked out, such as one whose profile is gone, fails on its own.
	const runCtxs = (yield* Effect.forEach(inputs, (input) =>
		Effect.option(contextForInput(operation, input, ctx)),
	)).flatMap((runCtx) => (Option.isSome(runCtx) ? [runCtx.value] : []));
	yield* warnIssues(runCtxs.flatMap((runCtx) => runCtx.settingsIssues.filter(isBrandIssue)));
	const profileNames = new Set(runCtxs.flatMap((runCtx) => runCtx.brandProfile?.name ?? []));
	if (profileNames.size > 0 && ctx.brandVariables.length > 0) {
		yield* Console.error(
			`! ${ctx.brandVariables.join(", ")} change brand.json only, not the brand profile ${[...profileNames].join(", ")} these posts use.`,
		);
	}
});

const NOUNS: Record<string, string> = {
	config: "Settings, folders, keys and tool checks",
	models:
		"The models of each job (images, clips, transcription, voices, music), their prices, and the one each job uses",
	brand: "The brands: brand.json and the profiles in brands/ that posts are made for",
	font: "The brand's font files: list them, or add one (CLI only)",
	layout: "The layouts captions, slides and covers are drawn in, and checking one holds its text",
	post: "Create, list, review and publish posts",
	script: "The story the user approves before anything is spent",
	voice: "The voice library in brand.json: search, listen and add the voices scripts name",
	source: "Bring audio into a post, and download or transcribe saved collections",
	audio: "Read the script aloud, make music, and transcribe audio with word timings",
	character:
		"The people, mascots and products that look the same in every beat: their reference pictures",
	world:
		"Named looks for a post's pictures, apart from its brand: style, what to avoid, model and pictures; sample and compare them",
	beat: "Split the audio into beats and give each an image prompt",
	image: "Generate or attach one image per beat",
	attempt:
		"Pick or reject the images, AI clips, voice-overs and music a post got, and report on them by model or world",
	clip: "Put a video on a beat, in place of its image: your own, or an AI clip of the image",
	caption: "Fix a caption word's spelling, drop a filler word, or move where a caption breaks",
	draft: "Preview, check and render the reviewable draft video",
	capcut: "Hand an approved draft to CapCut desktop",
	carousel:
		"Slides people swipe through, from the post's own pictures: write, check and render them per platform, and the user's review",
	slide: "Change one slide of a post's carousel",
	review:
		"The review page: serve it for the user, wait for their decisions, and enrol a passkey to confirm them",
	copy: "Each platform's caption, hashtags and cover hook, ready to paste",
	cover: "Each platform's cover: the hook over a picture without captions",
	note: "A note per post for your notes app, in the folder notes.dir names",
	outbox: "Copies of drafts and posts ready to publish, in the folder outbox.dir names",
	budget: "Spend against the daily and per-post caps",
	schema:
		"JSON Schemas of post.json, the settings, layouts, worlds and every command but review serve, review passkey and mcp serve",
};

/**
 * Groups operations by noun: `post create`, `post list`, … `extra` adds commands that aren't
 * operations under their noun, such as `review passkey`, which only the user's terminal runs.
 */
export const nounCommands = <Extra extends Command.Command.SubcommandEntry = never>(
	operations: ReadonlyArray<AppOperation>,
	ctx: Context,
	extra: Readonly<Record<string, ReadonlyArray<Extra>>> = {},
) => {
	const groups = new Map<string, Array<AppOperation>>();
	for (const op of operations) {
		const [noun] = commandPath(op.name);
		groups.set(noun, [...(groups.get(noun) ?? []), op]);
	}
	return [...groups.entries()].map(([noun, ops]) =>
		Command.make(noun).pipe(
			Command.withDescription(NOUNS[noun] ?? noun),
			Command.withSubcommands([...ops.map((op) => leaf(op, ctx)), ...(extra[noun] ?? [])]),
		),
	);
};

/** A top-level shortcut for an operation, such as `doctor` for `config check`. */
export const aliasCommand = (op: AppOperation, ctx: Context, name: string) => leaf(op, ctx, name);
