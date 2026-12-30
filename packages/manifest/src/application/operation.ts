// The operation registry. Each operation is declared once and offered twice: as a CLI command
// (`post create --post x`) and as an MCP tool (`post_create { post: "x" }`).
//
// Declare a parameter with `p.*`. That gives both its Effect Schema (for the MCP tool's input
// and the `schema` command's output) and its CLI flag, so the CLI and MCP can't drift apart.
// Every input is a flag, never a positional argument, so people and agents use the same shape.

import type { ShortsError } from "@shorts-studio/kernel";
import { failWith } from "@shorts-studio/kernel";
import { Effect, Option, Schema } from "effect";
import { Flag } from "effect/cli";
import type { Post } from "../domain/post.ts";
import type { Context } from "./context.ts";

/** A field of a tool's input Schema. Decoding it needs no services, so neither do the handlers. */
type Field = Schema.Codec<unknown, unknown>;

export interface Param<A> {
	/**
	 * The field in the MCP tool's input Schema. MCP input is decoded through it, so it gives a
	 * missing value the same default the CLI flag does.
	 */
	readonly field: Field;
	/** The CLI flag; its name is set when the operation is built, from the parameter's key. */
	readonly flag: (flagName: string) => Flag.Flag<A>;
	/** Set by `p.optional`. */
	readonly optional?: true;
}

export type Params = Readonly<Record<string, Param<unknown>>>;
export type InputOf<P extends Params> = {
	readonly [K in keyof P]: P[K] extends Param<infer A> ? A : never;
};

const described = <A>(flag: Flag.Flag<A>, description: string): Flag.Flag<A> =>
	flag.pipe(Flag.withDescription(description));

/** An optional boolean that reads as false when left out, like a CLI flag that isn't passed. */
const booleanField = (description: string): Field =>
	// Annotated first, so the description reaches the published JSON Schema.
	Schema.Boolean.annotate({ description }).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(false)),
	);

export const p = {
	string: (description: string): Param<string> => ({
		field: Schema.String.annotate({ description }),
		flag: (name) => described(Flag.String(name), description),
	}),
	int: (description: string): Param<number> => ({
		field: Schema.Int.annotate({ description }),
		flag: (name) => described(Flag.Int(name), description),
	}),
	number: (description: string): Param<number> => ({
		field: Schema.Finite.annotate({ description }),
		flag: (name) => described(Flag.Finite(name), description),
	}),
	boolean: (description: string): Param<boolean> => ({
		field: booleanField(description),
		flag: (name) => described(Flag.Boolean(name), description).pipe(Flag.withDefault(false)),
	}),
	literals: <const L extends ReadonlyArray<string>>(
		values: L,
		description: string,
	): Param<L[number]> => ({
		field: Schema.Literals(values).annotate({ description }),
		flag: (name) => described(Flag.Literals(name, values), description),
	}),
	/**
	 * A structured value, such as a list: the Schema itself over MCP, and JSON text on the CLI. A
	 * flag that isn't valid JSON, or doesn't match, is a usage error before anything runs.
	 */
	json: <A>(schema: Schema.Codec<A, unknown>, description: string): Param<A> => ({
		// Over MCP, JSON text too: a next step's argument is a string placeholder an agent may fill as text.
		field: Schema.Union([schema, Schema.fromJsonString(schema)]).annotate({ description }),
		flag: (name) =>
			described(
				Flag.String(name).pipe(Flag.withSchema(Schema.fromJsonString(schema))),
				`${description} (JSON text)`,
			),
	}),
	optional: <A>(param: Param<A>): Param<A | undefined> => ({
		field: Schema.optionalKey(param.field),
		flag: (name) => param.flag(name).pipe(Flag.optional, Flag.map(Option.getOrUndefined)),
		optional: true,
	}),
};

/** How a run was asked for: the CLI's `--dry-run` / `--yes`, or an MCP call. */
export interface RunMode {
	/** Describe what would happen (files, estimated cost) and change nothing. */
	readonly dryRun: boolean;
	/** Spending is confirmed: `--yes` on the CLI, `yes` over MCP. */
	readonly confirmed: boolean;
	/**
	 * What a batch dry run already planned to spend on earlier posts, so each post's budget counts
	 * it toward the day and the month. Absent outside a batch.
	 */
	readonly plannedUsd?: number;
	/**
	 * Who asked: an MCP client gives up after a while, so a wait for a post's render or a render
	 * slot is bounded there. Absent means the CLI.
	 */
	readonly via?: "cli" | "mcp";
	/**
	 * The caller asked for this dry run, so it may price a post the user hasn't approved yet. Absent
	 * on one that only stands in for a missing `yes`: that one refuses as the real run would. A real
	 * run never reads it. `runModeOf` (packages/usecases/src/confirm.ts) sets it, and `PRICE_ONLY`
	 * (packages/usecases/src/operations/before-approval.ts).
	 */
	readonly beforeApproval?: true;
}

/** A picture a result names. */
export interface Picture {
	/** Its absolute path. */
	readonly file: string;
	/** What it shows, such as the world it's drawn in, so pictures side by side can't be mixed up. */
	readonly label?: string;
}

/**
 * One command, the same on the CLI and MCP. `R` is the services its run needs: each context's
 * operations need only their own ports and those below, and `app` checks every one is provided.
 */
export interface Operation<P extends Params = Params, O = unknown, R = never> {
	/** `noun_verb`: the MCP tool name; the CLI command is the same words, `noun verb`. */
	readonly name: string;
	readonly description: string;
	readonly params: P;
	/** A Struct, because MCP requires a tool's result to be an object. */
	readonly output: Schema.Codec<O, unknown>;
	/** Decisions that belong to the user (approving a script or a draft) stay off MCP. */
	readonly surface: "cli-and-mcp" | "cli-only";
	/** Spends money: supports `--dry-run` everywhere, and needs `--yes` (`yes` over MCP). */
	readonly spends: boolean;
	/**
	 * False for a paid step that runs without `--yes`: transcription costs under a cent a post
	 * and runs before there is a script to approve. It still takes a dry run.
	 */
	readonly needsYes?: false;
	/**
	 * Its dry run gives a price before the user approved the script, while its paid run waits for
	 * that approval. So its `yes` field says that an estimate from before the approval doesn't count.
	 */
	readonly pricesBeforeApproval?: true;
	/**
	 * The parameters whose values belong to one post, such as a script, a file or a beat number.
	 * Given one, the CLI refuses to run the command on several posts: an agent picking posts by
	 * day would otherwise write the same content into each. A test checks each names a parameter.
	 */
	readonly perPost?: ReadonlyArray<string>;
	/**
	 * Goes on serving once its result is printed, until Ctrl-C (`review serve`). Over MCP the call
	 * returns at once, and what it serves lives as long as the MCP server.
	 */
	readonly keepsRunning?: true;
	readonly hints: {
		readonly readonly: boolean;
		readonly destructive: boolean;
		readonly idempotent: boolean;
		/** Reaches services outside this machine. */
		readonly openWorld: boolean;
	};
	// Declared as methods: TypeScript checks method parameters more loosely (bivariantly), so a
	// specific operation fits the registry's `Operation` without a cast.
	run(input: InputOf<P>, ctx: Context, mode: RunMode): Effect.Effect<O, ShortsError, R>;
	/**
	 * Whether the operation knows `name` as it is though no post has it, such as a deleted post still
	 * in the ledger. Then `name` isn't taken as short for a post with a date in front.
	 */
	knowsName?(name: string, ctx: Context): Effect.Effect<boolean>;
	/**
	 * Why a run on `post` needs its full slug, such as "it already has audio", or undefined when a
	 * name without its date will do. For a run that replaces work no copy is kept of, or records
	 * what can't be undone: on the wrong post, that would be lost.
	 */
	needsFullSlug?(input: InputOf<P>, post: Post, ctx: Context): string | undefined;
	/** Human-readable output; JSON is printed when absent or with `--json`. */
	render?(output: O): string;
	/**
	 * The pictures a result names: an MCP client gets each picture itself next to the result, since
	 * it may not read files.
	 */
	pictures?(output: O): ReadonlyArray<Picture>;
	/**
	 * For full-size `pictures`: the client gets copies at most this many pixels on their long side,
	 * each after its label. Without it they go as they are, so an operation that draws them small
	 * leaves it out.
	 */
	readonly picturesLongSide?: number;
}

/** Any operation, whatever it needs: for code that reads its name, params and output only. */
export type AnyOperation = Operation<Params, unknown, unknown>;

/**
 * `input` as the arguments of a step that runs `op` the same way: its own parameters only, since the
 * CLI's input holds batch flags too. A list goes as JSON text, which both surfaces read.
 */
export const stepArgs = (
	op: AnyOperation,
	input: Readonly<Record<string, unknown>>,
): Readonly<Record<string, string | number | true>> =>
	Object.fromEntries(
		Object.keys(op.params).flatMap((key) => {
			const value = input[key];
			if (value === undefined || value === false) return [];
			return typeof value === "string" || typeof value === "number" || value === true
				? [[key, value] as const]
				: [[key, JSON.stringify(value)] as const];
		}),
	);

/**
 * Registers an operation. A step that throws instead of failing (a defect) still reaches the user
 * as a ShortsError with a fix, so `--json` prints its one object and MCP its error, whatever broke.
 */
export const defineOperation = <P extends Params, O, R>(
	op: Operation<P, O, R>,
): Operation<P, O, R> => ({
	...op,
	run: (input, ctx, mode) =>
		op.run(input, ctx, mode).pipe(
			Effect.catchDefect((defect) =>
				// The whole trace goes to stderr first, so a bug report can say where it came from.
				Effect.sync(() =>
					ctx.log(defect instanceof Error ? (defect.stack ?? defect.message) : String(defect)),
				).pipe(Effect.andThen(Effect.fail(unexpected(defect)))),
			),
		),
});

const unexpected = failWith(
	"failed",
	"If the message names a file or folder, check it exists and can be written. Otherwise this is a bug: please report it.",
);

/** `text` as a regular expression that matches only itself. */
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A field name other than these. A rest record checks every key its key schema accepts, declared
 * fields included, so a plain string key would fail every field the tool does take.
 */
const otherThan = (names: ReadonlyArray<string>) =>
	Schema.String.pipe(
		Schema.check(Schema.isPattern(new RegExp(`^(?!(?:${names.map(escapeRegExp).join("|")})$)`))),
	);

/**
 * A Struct that refuses a field it doesn't have, naming the fields it does: Effect would
 * otherwise drop it, so a misspelt `dry_run` would be ignored and the call would spend. `what`
 * names the object in the message, e.g. "This tool".
 */
export const closedStruct = <const F extends Schema.Struct.Fields>(fields: F, what: string) => {
	const names = Object.keys(fields);
	const unknownField = Schema.Never.annotate({
		message: `${what} doesn't take this field. It takes: ${names.join(", ") || "nothing"}`,
	});
	return Schema.StructWithRest(Schema.Struct(fields), [
		Schema.Record(otherThan(names), unknownField),
	]);
};

const SPEND_THE_MONEY = "Spend the money. Only once the user has seen this run's dry-run estimate";

/** A tool's input: its parameters, plus `dryRun` when it spends, and no other field. */
export const toolInputSchema = (op: AnyOperation) => {
	const fields: Record<string, Field> = {};
	for (const [key, param] of Object.entries(op.params)) fields[key] = param.field;
	if (op.spends) {
		fields["dryRun"] = booleanField(
			"Describe the files and estimated cost without spending anything",
		);
	}
	// Like the CLI's --yes: without it, a run that would spend stops after its dry run.
	if (op.spends && op.needsYes !== false) {
		fields["yes"] = booleanField(
			op.pricesBeforeApproval === true
				? `${SPEND_THE_MONEY}; one from before they approved the script doesn't count`
				: SPEND_THE_MONEY,
		);
	}
	return closedStruct(fields, "This tool");
};
