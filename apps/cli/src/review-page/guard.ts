// What every request to the review page must pass before any route sees it. The page listens on
// 127.0.0.1 only, but any site the user has open could still send requests there: a site that
// rebinds its own name to 127.0.0.1 is stopped by the Host check, one that posts a form by the
// Origin and content-type checks, and every other path without the token gets nothing.

import { timingSafeEqual } from "node:crypto";
import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

/** Who may ask: the page's own address, on this machine, on its port. */
export interface PageAddress {
	readonly token: string;
	readonly port: number;
}

/** The names the page answers to. */
const hostsOf = (port: number): ReadonlyArray<string> => [`127.0.0.1:${port}`, `localhost:${port}`];

/** Whether `given` is the token, compared in constant time so its length and letters don't leak. */
const isToken = (given: string, token: string): boolean => {
	const a = Buffer.from(given);
	const b = Buffer.from(token);
	return a.length === b.length && timingSafeEqual(a, b);
};

/** The media type of a `Content-Type`, without its parameters: `application/json; charset=utf-8`. */
const mediaTypeOf = (contentType: string | undefined): string =>
	(contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

/** The request as the guard reads it. */
export interface GuardedRequest {
	readonly method: string;
	readonly url: string;
	readonly headers: Readonly<Record<string, string | undefined>>;
}

/**
 * The status a request is refused with, or undefined when it may go on. No body ever goes with a
 * refusal: a request that fails here learns nothing about the posts.
 */
export const refusalOf = (request: GuardedRequest, address: PageAddress): number | undefined => {
	const host = (request.headers["host"] ?? "").toLowerCase();
	if (!hostsOf(address.port).includes(host)) return 421;
	// No CORS, ever: a preflight finds nothing, so a cross-site page can't send JSON here.
	if (request.method === "OPTIONS") return 404;
	const [first = ""] = request.url.split(/[/?]/u).filter(Boolean);
	if (!isToken(first, address.token)) return 404;
	if (request.method === "POST") {
		const origin = request.headers["origin"] ?? "";
		if (!hostsOf(address.port).some((name) => origin === `http://${name}`)) return 403;
		if (mediaTypeOf(request.headers["content-type"]) !== "application/json") return 415;
	}
	return undefined;
};

/**
 * Headers every answer carries: the token stays out of other sites' `Referer`, no answer is
 * sniffed as another type, no other page frames this one, and scripts, styles and media come
 * from the page itself.
 */
const SECURITY_HEADERS = {
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
	"Content-Security-Policy":
		"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

/** The guard, for every route of the page. */
export const guardLayer = (address: PageAddress) =>
	HttpRouter.middleware(
		(app) =>
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				const refused = refusalOf(request, address);
				const response =
					refused === undefined ? yield* app : HttpServerResponse.empty({ status: refused });
				return HttpServerResponse.setHeaders(response, SECURITY_HEADERS);
			}),
		{ global: true },
	);
