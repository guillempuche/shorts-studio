// The one error type commands fail with, and the reasons it can carry.
//
// Every failure says what went wrong (`message`) and what to do about it (`fix`). The reader is
// often an agent, and an agent with no next step retries blindly. The `reason` is a tagged
// error, so code can handle one kind with `Effect.catchReason("ShortsError", "NotFound", …)`.
// Its `code` is stable and documented: it sets the exit code, and it's what scripts match on.

import { Runtime, Schema, SchemaIssue } from "effect";
import { NextStep } from "./next-step.ts";
import { Problem } from "./problems.ts";

export const ErrorCode = Schema.Literals([
	"failed",
	"usage",
	"needs-confirmation",
	"needs-approval",
	"over-budget",
	"not-found",
	"conflict",
	"stale",
	"missing-tool",
	"missing-key",
	"provider",
	"interrupted",
	"problems",
]);
export type ErrorCode = typeof ErrorCode.Type;

/**
 * What every reason says. `nextSteps` gives the steps its fix names as data, in the shape results
 * use, so an agent can tell its own step from the user's without reading the fix.
 */
const said = {
	message: Schema.String,
	fix: Schema.String,
	nextSteps: Schema.optionalKey(Schema.Array(NextStep)),
};

export class Failed extends Schema.TaggedError<Failed>()("Failed", said) {}
export class Usage extends Schema.TaggedError<Usage>()("Usage", said) {}
/** Show the user the estimate, then run it again with `--yes` (`yes: true` over MCP). */
export class NeedsConfirmation extends Schema.TaggedError<NeedsConfirmation>()(
	"NeedsConfirmation",
	said,
) {}
/** The step waits on the user's own decision (an approval): the agent stops and asks. */
export class NeedsApproval extends Schema.TaggedError<NeedsApproval>()("NeedsApproval", said) {}
export class OverBudget extends Schema.TaggedError<OverBudget>()("OverBudget", said) {}
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", said) {}
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", said) {}
export class Stale extends Schema.TaggedError<Stale>()("Stale", said) {}
export class MissingTool extends Schema.TaggedError<MissingTool>()("MissingTool", said) {}
export class MissingKey extends Schema.TaggedError<MissingKey>()("MissingKey", said) {}
/** The provider's answer is unknown or unusable: a 5xx, a dropped connection, a bad reply. */
export class ProviderFailed extends Schema.TaggedError<ProviderFailed>()("ProviderFailed", said) {}
/** The provider answered no, with an HTTP 4xx: it took nothing on, so it billed nothing. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", said) {}
/** The provider gave up on a request without billing it: waiting for it again never succeeds. */
export class RequestEnded extends Schema.TaggedError<RequestEnded>()("RequestEnded", said) {}
/**
 * The provider's request is over and can't be fetched any more, and it may have been billed: its
 * result expired, or the model rejected the input after taking the job on.
 */
export class RequestGone extends Schema.TaggedError<RequestGone>()("RequestGone", said) {}
/**
 * The request never left this machine: the connection was refused, the name didn't resolve, or
 * the TLS handshake failed. The provider saw nothing, so it billed nothing.
 */
export class NotSent extends Schema.TaggedError<NotSent>()("NotSent", said) {}
/** Ctrl-C or a signal stopped the run. Only the CLI builds it, to say how to resume. */
export class Interrupted extends Schema.TaggedError<Interrupted>()("Interrupted", said) {}
/**
 * A check found problems: they're the result, as data, but the run still exits 1 so a script
 * can tell. Built with `failWithProblems`, which always sets them.
 */
export class ChecksFound extends Schema.TaggedError<ChecksFound>()("ChecksFound", {
	...said,
	problems: Schema.optionalKey(Schema.Array(Problem)),
}) {}

export const Reason = Schema.Union([
	Failed,
	Usage,
	NeedsConfirmation,
	NeedsApproval,
	OverBudget,
	NotFound,
	Conflict,
	Stale,
	MissingTool,
	MissingKey,
	ProviderFailed,
	Refused,
	RequestEnded,
	RequestGone,
	NotSent,
	Interrupted,
	ChecksFound,
]);
export type Reason = typeof Reason.Type;

const CODE: Readonly<Record<Reason["_tag"], ErrorCode>> = {
	Failed: "failed",
	Usage: "usage",
	NeedsConfirmation: "needs-confirmation",
	NeedsApproval: "needs-approval",
	OverBudget: "over-budget",
	NotFound: "not-found",
	Conflict: "conflict",
	Stale: "stale",
	MissingTool: "missing-tool",
	MissingKey: "missing-key",
	ProviderFailed: "provider",
	Refused: "provider",
	RequestEnded: "provider",
	RequestGone: "provider",
	NotSent: "provider",
	Interrupted: "interrupted",
	ChecksFound: "problems",
};

/** What every reason says, to build one from another's words. */
export type Said = Schema.Struct.Type<typeof said>;

/**
 * The reason `fail` builds for each code. `provider` builds `ProviderFailed`, the outcome-unknown
 * reason that keeps a reservation counted: a refusal, an ended request or one never sent needs
 * `failBecause`.
 */
const REASON: Readonly<Record<ErrorCode, new (said: Said) => Reason>> = {
	failed: Failed,
	usage: Usage,
	"needs-confirmation": NeedsConfirmation,
	"needs-approval": NeedsApproval,
	"over-budget": OverBudget,
	"not-found": NotFound,
	conflict: Conflict,
	stale: Stale,
	"missing-tool": MissingTool,
	"missing-key": MissingKey,
	provider: ProviderFailed,
	interrupted: Interrupted,
	problems: ChecksFound,
};

/** Process exit code per error code; see docs/architecture.md#exit-codes. */
export const exitCodeOf = (code: ErrorCode): number => {
	switch (code) {
		case "usage":
			return 2;
		case "needs-confirmation":
		case "needs-approval":
			return 3;
		case "over-budget":
			return 4;
		// What a shell gives a program stopped by Ctrl-C (128 + SIGINT).
		case "interrupted":
			return 130;
		default:
			return 1;
	}
};

/** Its `message` and `fix` are read from its reason, so the two can't disagree. */
export class ShortsError extends Schema.TaggedError<ShortsError>()("ShortsError", {
	reason: Reason,
}) {
	override get message(): string {
		return this.reason.message;
	}
	get fix(): string {
		return this.reason.fix;
	}
	get nextSteps(): ReadonlyArray<NextStep> {
		return this.reason.nextSteps ?? [];
	}
	get code(): ErrorCode {
		return CODE[this.reason._tag];
	}
	override get [Runtime.errorExitCode](): number {
		return exitCodeOf(this.code);
	}
	// The CLI prints every ShortsError itself (as text or JSON), so the runtime must not
	// print it a second time. A getter, so it stays out of the error's JSON.
	override get [Runtime.errorReported](): boolean {
		return false;
	}
}

export const failBecause = (reason: Reason): ShortsError => new ShortsError({ reason });

export const fail = (
	code: ErrorCode,
	message: string,
	fix: string,
	nextSteps?: ReadonlyArray<NextStep>,
): ShortsError =>
	failBecause(
		new REASON[code]({
			message,
			fix,
			...(nextSteps === undefined || nextSteps.length === 0 ? {} : { nextSteps }),
		}),
	);

/** `error` with `words` after its message: the same kind of reason, so what handles it still does. */
export const alsoSaying = (error: ShortsError, words: string): ShortsError => {
	const SameReason = error.reason.constructor as new (
		fields: typeof error.reason,
	) => typeof error.reason;
	return failBecause(new SameReason({ ...error.reason, message: `${error.message} ${words}` }));
};

/** A check's problems, as the error a script sees (exit 1) and an agent reads as data. */
export const failWithProblems = (
	message: string,
	fix: string,
	problems: ReadonlyArray<Problem>,
	nextSteps?: ReadonlyArray<NextStep>,
): ShortsError =>
	failBecause(
		new ChecksFound({
			message,
			fix,
			problems,
			...(nextSteps === undefined ? {} : { nextSteps }),
		}),
	);

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

/** What a Schema failure found wrong: each bad field's path, with what's wrong with it. */
export const schemaIssues = (
	error: Schema.SchemaError,
): ReadonlyArray<{ readonly path: ReadonlyArray<string>; readonly message: string }> =>
	formatIssues(error.issue).issues.map(({ path, message }) => ({
		path: (path ?? []).map((key) => String(typeof key === "object" ? key.key : key)),
		message,
	}));

/**
 * A Schema failure as one line for a `message`,
 * e.g. `caps.dailyUsd: Expected a value greater than or equal to 0, got -1`.
 */
export const issueLine = (error: Schema.SchemaError): string =>
	schemaIssues(error)
		.map(({ path, message }) => (path.length === 0 ? message : `${path.join(".")}: ${message}`))
		.join("; ");

/** The documented error shape: what `--json` prints and what an MCP tool returns. */
export const ErrorReport = Schema.Struct({
	code: ErrorCode,
	...said,
	/** What a check found, with code `problems`. */
	problems: Schema.optionalKey(Schema.Array(Problem)),
});

/** The error as it's reported; `nextSteps` and `problems` only when there are some. */
export const reportOf = (error: ShortsError): typeof ErrorReport.Type => {
	const problems = error.reason._tag === "ChecksFound" ? (error.reason.problems ?? []) : [];
	return {
		code: error.code,
		message: error.message,
		fix: error.fix,
		...(error.nextSteps.length === 0 ? {} : { nextSteps: error.nextSteps }),
		...(problems.length === 0 ? {} : { problems }),
	};
};
