// What the review page's routes share: answering with JSON or an error's report, decoding a
// route's parameters strictly, and serving a file from a folder with byte ranges.

import { type ErrorCode, fail, reportOf, type ShortsError } from "@shorts-studio/kernel";
import { type Answers, type Events, STRICT } from "@shorts-studio/review-contract";
import { Effect, type Schema } from "effect";
import * as Sse from "effect/encoding/Sse";
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http";

const STATUS_OF: Partial<Record<ErrorCode, number>> = {
	usage: 400,
	"needs-approval": 403,
	"not-found": 404,
	conflict: 409,
	stale: 409,
};

/** A failure as the page reads it: the error's report, with a status that matches its code. */
export const errorResponse = (error: ShortsError) =>
	HttpServerResponse.jsonUnsafe(reportOf(error), {
		status: STATUS_OF[error.code] ?? 500,
		headers: { "Cache-Control": "no-store" },
	});

export const jsonResponse = (body: unknown) =>
	HttpServerResponse.jsonUnsafe(body, { headers: { "Cache-Control": "no-store" } });

/** Answers with `effect`'s result as JSON, or its failure as an error the page shows. */
export const answer = <A, R>(effect: Effect.Effect<A, ShortsError, R>) =>
	effect.pipe(
		Effect.map(jsonResponse),
		Effect.catch((error) => Effect.succeed(errorResponse(error))),
	);

type AddressOf<M extends "GET" | "POST"> = keyof Answers extends infer K
	? K extends `${M} ${infer Address extends `/${string}`}`
		? Address
		: never
	: never;

/**
 * A route the page reads as JSON: `effect` gives what the contract says `address` answers, so one
 * that lacks a field the page needs, or gives nothing at all, doesn't compile.
 */
export const jsonRoute = <M extends "GET" | "POST", A extends AddressOf<M>, R>(
	method: M,
	address: A,
	effect: Effect.Effect<Answers[`${M} ${A}` & keyof Answers], ShortsError, R>,
) => HttpRouter.route(method, address, answer(effect));

/** One of the contract's events, as the change stream carries it; `message` goes with no name. */
export const eventText = <Name extends keyof Events>(name: Name, data: Events[Name]): string =>
	Sse.encoder.write({ _tag: "Event", event: name, id: undefined, data: JSON.stringify(data) });

/**
 * The route's path and query parameters decoded with `schema`; anything else names nothing on
 * the page, so it's not found.
 */
export const routeParams = <
	A,
	I extends Readonly<Record<string, string | ReadonlyArray<string> | undefined>>,
>(
	schema: Schema.Codec<A, I>,
) =>
	HttpRouter.schemaParams(schema, STRICT).pipe(
		Effect.mapError(() => fail("not-found", "Nothing is there.", "Use the page's own links.")),
	);

/**
 * Serves `file` from the post's folder `dir` with Effect's static server, so the browser gets
 * byte ranges to seek in, and a 304 when it already has it. `cacheControl` is `no-cache` unless
 * the address names the file's content, as a picture's hash does.
 */
export const serveFromPost = (
	dir: string,
	file: string,
	request: HttpServerRequest.HttpServerRequest,
	cacheControl = "no-cache",
) =>
	Effect.gen(function* () {
		const app = yield* HttpStaticServer.make({
			root: dir,
			index: undefined,
			cacheControl,
		});
		return yield* app.pipe(
			Effect.provideService(
				HttpServerRequest.HttpServerRequest,
				request.modify({ url: `/${file}` }),
			),
		);
	}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 404 }))));

/** What a route's path and query parameters arrive as. */
export type RouteInput = Readonly<Record<string, string | ReadonlyArray<string> | undefined>>;
