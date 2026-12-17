// What every provider's layer asks for: the `ProviderContext` as a service, and Effect's
// `HttpClient` for the services it reaches. Also how a failed call to a provider is sorted, since
// that decides whether its reservation in the ledger is freed, and how its fix opens.
//
// Three layers: this file tells how the call failed (never sent, answered, or no answer); each
// provider's own module decodes what it said in its error body; the reason follows from both.

import {
	failBecause,
	NotSent,
	ProviderFailed,
	type Reason,
	Refused,
	type ShortsError,
} from "@shorts-studio/domain/errors";
import type { NextStep } from "@shorts-studio/domain/next-step";
import type { Check } from "@shorts-studio/usecases/ports";
import type { KeySpec } from "@shorts-studio/usecases/run-context";
import { userStep } from "@shorts-studio/usecases/steps";
import { Context, Effect, Layer } from "effect";
import {
	FetchHttpClient,
	type HttpClient,
	HttpClientError,
	type HttpClientResponse,
} from "effect/http";
import { type ProviderContext, urlVariable } from "./node.ts";

export class ProviderEnv extends Context.Service<ProviderEnv, ProviderContext>()(
	"shorts-studio/ProviderEnv",
) {}

/** A provider's layer with what it needs: this context, and HTTP over the platform's fetch. */
export const withEnv = <A, E>(
	layer: Layer.Layer<A, E, ProviderEnv | HttpClient.HttpClient>,
	ctx: ProviderContext,
): Layer.Layer<A, E> =>
	Layer.provide(layer, [Layer.succeed(ProviderEnv, ctx), FetchHttpClient.layer]);

/**
 * A warning row when `SHORTS_<PROVIDER>_URL` sends a provider's requests elsewhere: a test address
 * left set would make every real run fail, or reach a service that isn't the provider.
 */
export const addressChecks = (ctx: ProviderContext, provider: string): ReadonlyArray<Check> => {
	const address = ctx.endpoints[provider];
	if (address === undefined) return [];
	const variable = urlVariable(provider);
	return [
		{
			name: variable,
			status: "warn",
			detail: `${provider} requests go to ${address}, not ${provider}'s own service`,
			fix: `Unset ${variable} to reach ${provider} itself; keep it only while testing.`,
			// What its paid calls would fail with, not a missing tool.
			code: "provider",
		},
	];
};

/**
 * A free service reached over the network. Declare it on one line, as a `PaidService` is, so
 * scripts/dev-sandbox.sh points it at a refusing port too.
 */
export interface NetworkService {
	/** Its name in `SHORTS_<ID>_URL` and config.json, such as `fal`. */
	readonly id: string;
	/** Its name as the user knows it, such as FAL. */
	readonly name: string;
}

/** A paid service, as the fix messages name it. */
export interface PaidService extends NetworkService {
	readonly key: KeySpec;
}

/**
 * The innermost error behind `cause`: for fetch, the system error (ECONNREFUSED…) behind
 * "fetch failed". When Node tried several addresses, that's an `AggregateError` of one per address.
 */
const deepest = (cause: unknown, seen: ReadonlySet<unknown> = new Set()): Error | undefined =>
	cause instanceof Error && !seen.has(cause)
		? (deepest(cause.cause, new Set([...seen, cause])) ?? cause)
		: undefined;

/** An error's own words; an `AggregateError` has none, only its errors'. */
const wordsOf = (error: Error): string =>
	error instanceof AggregateError && error.message === ""
		? error.errors
				.map((inner) => (inner instanceof Error ? inner.message : String(inner)))
				.join("; ")
		: error.message;

/**
 * Codes raised before a request's first byte is written, so the service never saw it.
 * `ECONNRESET`, `EPIPE` and `UND_ERR_SOCKET` are left off on purpose: a reused connection can
 * raise them after it wrote the request.
 */
const NOT_SENT_CODES: ReadonlySet<string> = new Set([
	"ECONNREFUSED",
	"ENOTFOUND",
	"EAI_AGAIN",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"EADDRNOTAVAIL",
	"UND_ERR_CONNECT_TIMEOUT",
	"DEPTH_ZERO_SELF_SIGNED_CERT",
	"SELF_SIGNED_CERT_IN_CHAIN",
	"UNABLE_TO_VERIFY_LEAF_SIGNATURE",
	"UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
	"ERR_TLS_CERT_ALTNAME_INVALID",
	"ERR_TLS_HANDSHAKE_TIMEOUT",
	"ERR_SSL_WRONG_VERSION_NUMBER",
]);
/**
 * Certificate checks, which run during the handshake. Other `ERR_SSL_` and `ERR_TLS_` codes are left
 * off: a reused connection can raise them after it wrote the request.
 */
const NOT_SENT_PREFIXES = ["CERT_"];

const neverSent = (error: Error): boolean => {
	if (error instanceof AggregateError) {
		// One per address tried: if any of them got as far as sending, the request may be out.
		return (
			error.errors.length > 0 &&
			error.errors.every((inner) => inner instanceof Error && neverSent(inner))
		);
	}
	const code = (error as { readonly code?: unknown }).code;
	if (typeof code === "string") {
		return NOT_SENT_CODES.has(code) || NOT_SENT_PREFIXES.some((prefix) => code.startsWith(prefix));
	}
	// fetch refuses the ports browsers block (1, 9…) itself, before connecting, without a code.
	return error.message === "bad port";
};

/**
 * Why `error` proves the request never left this machine, or undefined when it may have. A URL
 * or body that couldn't be built stops it before sending; so do the connection failures above.
 */
const notSentBecause = (error: unknown): string | undefined => {
	if (!HttpClientError.isHttpClientError(error)) return undefined;
	const { reason } = error;
	if (reason._tag === "InvalidUrlError" || reason._tag === "EncodeError") {
		const cause = deepest(reason.cause);
		return reason.description ?? (cause === undefined ? reason.message : wordsOf(cause));
	}
	if (reason._tag !== "TransportError") return undefined;
	const cause = deepest(reason.cause);
	return cause !== undefined && neverSent(cause) ? wordsOf(cause) : undefined;
};

/**
 * A reply body without the data URIs a validation error can echo back: they're the user's own
 * pictures, inline, and would fill the message with base64.
 */
export const withoutDataUris = (body: string): string =>
	body.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, "data:…");

/** How long an error reply's body may take to arrive: it mustn't outlast the call it explains. */
const ERROR_BODY_TIMEOUT = "10 seconds";

/** What a provider said in an error reply, as its own module decodes it. */
export interface ProviderSaid {
	/** Its words, without any input it echoed back. */
	readonly words: string;
	/** Its machine-readable reason, such as `insufficient_permissions`. */
	readonly code?: string | undefined;
	/** The id it gives the call, for its support. */
	readonly requestId?: string | undefined;
}

/** What to do about a failure, after the sentence that says whether it was counted. */
export interface Fix {
	readonly text: string;
	/** The steps it names, such as the user's own change to the account. */
	readonly nextSteps?: ReadonlyArray<NextStep> | undefined;
}

/** How a provider reads its own error replies, into what it said (`S`). */
export interface ErrorReader<S extends ProviderSaid = ProviderSaid> {
	/** What an error reply says. `headers` are lower-case, as fetch gives them. */
	readonly said: (status: number, body: string, headers: Readonly<Record<string, string>>) => S;
	/** The fix for what it said, or undefined for the status's own. */
	readonly fixFor?: (said: S, status: number) => Fix | undefined;
}

/** The first 300 characters of the body, for a provider whose replies aren't decoded. */
export const plainSaid = (_status: number, body: string): ProviderSaid => ({
	words: withoutDataUris(body).slice(0, 300),
});

/** How the replies of a provider whose error bodies aren't decoded are read. */
export const PLAIN_ERRORS: ErrorReader = { said: plainSaid };

/** How a call failed: it never left the machine, the provider answered, or there's no answer. */
export type Reply<S extends ProviderSaid = ProviderSaid> =
	| { readonly _tag: "NotSent"; readonly why: string; readonly message: string }
	| {
			readonly _tag: "Answered";
			readonly status: number;
			/** Undefined when its body couldn't be read. */
			readonly said: S | undefined;
			readonly message: string;
	  }
	| { readonly _tag: "NoAnswer"; readonly message: string };

/** How much of a provider's words a message keeps: a list of problems can run long. */
const WORDS_KEPT = 300;

/**
 * A message for what the provider said: its words, and its request id when it gave one. Decoded
 * words can still quote an inline picture or list many problems, so they're cut like a raw body.
 */
const answeredMessage = (status: number, where: string, said: ProviderSaid): string => {
	const words = withoutDataUris(said.words);
	const kept = words.length > WORDS_KEPT ? `${words.slice(0, WORDS_KEPT)}…` : words;
	return `HTTP ${status} from ${where}: ${kept}${said.requestId === undefined ? "" : ` (request ${said.requestId})`}`;
};

/** Sorts a failed call, reading an error reply's body with `reader`. */
export const replyOf =
	<S extends ProviderSaid>(reader: ErrorReader<S>) =>
	(error: unknown): Effect.Effect<Reply<S>> => {
		if (HttpClientError.isHttpClientError(error) && error.reason._tag === "StatusCodeError") {
			const { response, methodAndUrl } = error.reason;
			return response.text.pipe(
				Effect.timeout(ERROR_BODY_TIMEOUT),
				Effect.map((body): Reply<S> => {
					const said = reader.said(response.status, body, response.headers);
					const message = answeredMessage(response.status, methodAndUrl, said);
					return { _tag: "Answered", status: response.status, said, message };
				}),
				Effect.orElseSucceed(
					(): Reply<S> => ({
						_tag: "Answered",
						status: response.status,
						said: undefined,
						message: error.message,
					}),
				),
			);
		}
		const why = notSentBecause(error);
		return explain(error).pipe(
			Effect.map(
				(message): Reply<S> =>
					why === undefined ? { _tag: "NoAnswer", message } : { _tag: "NotSent", why, message },
			),
		);
	};

/**
 * A failed call in words. For an error status: the status, the method and URL (with secrets in
 * it redacted) and the start of the body sent back. For a connection that failed: why, so the
 * fix has something to go on.
 */
export const explain = (error: unknown): Effect.Effect<string> => {
	if (HttpClientError.isHttpClientError(error) && error.reason._tag === "StatusCodeError") {
		return replyOf(PLAIN_ERRORS)(error).pipe(Effect.map((reply) => reply.message));
	}
	if (HttpClientError.isHttpClientError(error) && error.reason._tag === "TransportError") {
		const { description, cause } = error.reason;
		// A timeout already says why in its description; a failed fetch says why only in its cause.
		const why = description === undefined ? deepest(cause) : undefined;
		return Effect.succeed(why === undefined ? error.message : `${error.message}: ${wordsOf(why)}`);
	}
	return Effect.succeed(error instanceof Error ? error.message : String(error));
};

/**
 * Whether an answered status proves the provider took nothing on. A 408 or 499 can come from a
 * gateway after the service started the job, so neither does.
 */
export const isRefusal = (status: number): boolean =>
	status >= 400 && status < 500 && status !== 408 && status !== 499;

// Each fix starts by saying whether the cost was counted, since that decides whether running it
// again pays twice. A free call's says nothing about cost.

const notSentFix = (service: NetworkService, why: string, free: boolean): string =>
	`${free ? "" : "Nothing was sent, so nothing was counted. "}${service.name} can't be reached from this machine (${why}). Tell the user: it needs a working connection, without a VPN or firewall blocking it, or a correct ${urlVariable(service.id)}. Running it again before that fails the same way.`;

/** The fix for a status a provider's own codes don't cover. */
const statusFix = (service: PaidService, status: number): Fix => {
	const same = "Running it again unchanged gets the same answer.";
	if (status === 401 || status === 403) {
		return {
			text: `It didn't accept ${service.key.env}: check it first. ${same}`,
			nextSteps: [userStep(undefined, `check ${service.key.env}`)],
		};
	}
	if (status === 429) {
		return { text: "It's limiting how often it's called: wait a minute, then run it again." };
	}
	return {
		text: `Check the request itself: the model's options in config.json, or the input. ${same}`,
	};
};

const UNKNOWN_FIX =
	"The outcome is unknown, so its cost stays counted. Running it again pays for a new request: wait a few minutes first.";

/** For a request the service ended without a result, which it doesn't bill. */
export const endedFix = (service: PaidService): string =>
	`${service.name} ended the request without a result, so nothing was counted.`;

/** For a job the service took on: it may be billed, and the same request can be checked again. */
export const takenFix = (service: PaidService, then?: string): string =>
	then === undefined
		? `${service.name} took this request on, so its cost stays counted. Check the connection and ${service.key.env}, then check on the same request again rather than sending a new one.`
		: `${service.name} took this request on, so its cost stays counted. ${then} Then check on the same request again rather than sending a new one.`;

/** What a call is to the ledger: one that pays, one about a job already paid for, or a free one. */
export type CallKind = "send" | "read" | "free";

/** The provider's own fix for what it said, when its body could be read. */
const ownFix = <S extends ProviderSaid>(
	reader: ErrorReader<S>,
	said: S | undefined,
	status: number,
): Fix | undefined => (said === undefined ? undefined : reader.fixFor?.(said, status));

const withSteps = (fix: Fix) =>
	fix.nextSteps === undefined || fix.nextSteps.length === 0 ? {} : { nextSteps: fix.nextSteps };

/** The reason for a failed call of `kind`, from how it failed. */
export const reasonOf = <S extends ProviderSaid>(
	service: PaidService,
	kind: CallKind,
	reply: Reply<S>,
	reader: ErrorReader<S>,
): Reason => {
	const { message } = reply;
	const free = kind === "free";
	// A read is about a job already taken on, so it never says NotSent: the ledger would free it.
	if (reply._tag === "NotSent" && kind !== "read") {
		return new NotSent({ message, fix: notSentFix(service, reply.why, free) });
	}
	if (reply._tag !== "Answered") {
		if (kind === "read") return new ProviderFailed({ message, fix: takenFix(service) });
		return new ProviderFailed({
			message,
			fix: free
				? `${service.name} didn't answer. It costs nothing: try again in a few minutes.`
				: UNKNOWN_FIX,
		});
	}
	const { status, said } = reply;
	const own = ownFix(reader, said, status);
	const fix = own ?? statusFix(service, status);
	if (kind === "read") {
		// A check on a job already taken: only a refusal of the key or account says what to change.
		const then =
			status === 401 || status === 403
				? (own?.text ?? `It didn't accept ${service.key.env}: check it first.`)
				: undefined;
		return new ProviderFailed({
			message,
			fix: takenFix(service, then),
			...(then === undefined ? {} : withSteps(fix)),
		});
	}
	if (isRefusal(status)) {
		const opening = free
			? `${service.name} refused it.`
			: `${service.name} refused the request, so nothing was counted.`;
		return new Refused({ message, fix: `${opening} ${fix.text}`, ...withSteps(fix) });
	}
	const opening = free
		? `${service.name} didn't answer properly. It costs nothing: try again in a few minutes.`
		: UNKNOWN_FIX;
	return new ProviderFailed({
		message,
		fix: own === undefined ? opening : `${opening} ${own.text}`,
		...(own === undefined ? {} : withSteps(own)),
	});
};

/** Fails with the reason for a failed call of `kind`, reading error replies with `reader`. */
export const failureOf =
	<S extends ProviderSaid>(service: PaidService, kind: CallKind, reader: ErrorReader<S>) =>
	(error: unknown): Effect.Effect<never, ShortsError> =>
		replyOf(reader)(error).pipe(
			Effect.flatMap((reply) => Effect.fail(failBecause(reasonOf(service, kind, reply, reader)))),
		);

/** A paid reply's content type and body, to check before it's saved as audio. */
export interface AudioReply {
	readonly type: string | undefined;
	readonly bytes: Uint8Array;
}

/** Reads a reply's body, with its content type. */
export const audioReplyOf = (response: HttpClientResponse.HttpClientResponse) =>
	response.arrayBuffer.pipe(
		Effect.map(
			(bytes): AudioReply => ({
				type: response.headers["content-type"],
				bytes: new Uint8Array(bytes),
			}),
		),
	);

/**
 * The audio in a paid reply, or a failure when the reply is empty or JSON or text: written as an
 * MP3, it would be skipped as made on every later run. Any other type passes, since neither voice
 * provider documents the one it sends. It may have been billed, so its cost stays counted.
 */
export const audioOf =
	<S extends ProviderSaid>(service: PaidService, reader: ErrorReader<S>) =>
	({ type, bytes }: AudioReply): Effect.Effect<Uint8Array, ShortsError> => {
		const isText = type !== undefined && /^(application\/json|text\/)/i.test(type);
		if (bytes.length > 0 && !isText) return Effect.succeed(bytes);
		const said =
			bytes.length === 0
				? undefined
				: // An error body is short; the start is enough to say what came back.
					reader.said(200, new TextDecoder().decode(bytes.slice(0, 4096)), {});
		return Effect.fail(
			failBecause(
				new ProviderFailed({
					message: `${service.name} answered without audio (${bytes.length === 0 ? "an empty body" : type})${said === undefined ? "" : `: ${said.words.replace(/\.$/, "")}`}.`,
					fix: "Nothing was saved, and its cost stays counted: the call may have been billed. Running it again pays for a new request: tell the user if it happens again.",
				}),
			),
		);
	};

/**
 * For a call that asks the service to take a job on (submit, transcribe): a request that never
 * left the machine is `NotSent` and a 4xx is `Refused`, both of which billed nothing. Anything
 * else leaves the outcome unknown: a gateway can answer 5xx, or a connection drop, after the
 * service took the job on.
 */
export const providerFailure = (service: PaidService) => failureOf(service, "send", PLAIN_ERRORS);

/**
 * For a call about a job the service already took on (checking on it, fetching its result):
 * every failure leaves the outcome unknown, a 4xx included. The job may have run and been
 * billed, so this never says `Refused` or `NotSent`, which the ledger reads as "nothing was billed".
 */
export const readFailure = (service: PaidService) => failureOf(service, "read", PLAIN_ERRORS);
