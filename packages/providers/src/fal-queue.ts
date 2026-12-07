// FAL's queue API (docs.fal.ai, "Queue API"), shared by its image and clip models: submit a
// request, ask until it's done, read its result, download what it made.
//
// Submitting and collecting are separate calls on purpose. The use case saves the request's
// status and result URLs before waiting, so a run that is cut short picks up the same request
// next time instead of paying for a new one.

import { open } from "node:fs/promises";
import { fail, failBecause, RequestEnded, ShortsError } from "@shorts-studio/domain/errors";
import type { KeySpec } from "@shorts-studio/usecases/context";
import { requireKey } from "@shorts-studio/usecases/inputs";
import type { QueuedRequest } from "@shorts-studio/usecases/ports";
import { Effect, Redacted, Schedule, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { endedFix, type PaidService, ProviderEnv, providerFailure, readFailure } from "./env.ts";

export const FAL_KEY: KeySpec = { env: "FAL_KEY", keychain: "fal-key" };
export const FAL: PaidService = { id: "fal", name: "FAL", key: FAL_KEY };
const BASE_URL = "https://queue.fal.run";

/** How long one check on a request may take before it counts as a dropped connection. */
const CHECK_TIMEOUT = "30 seconds";
/** How long a finished image may take to download. */
const IMAGE_DOWNLOAD_TIMEOUT = "2 minutes";
/** How long a finished video may take to download: it's many times an image's size. */
const VIDEO_DOWNLOAD_TIMEOUT = "5 minutes";

const Submitted = Schema.Struct({
	request_id: Schema.String,
	status_url: Schema.String,
	response_url: Schema.String,
});
const Status = Schema.Struct({ status: Schema.String });

/** A write to `output`, failing as this machine's problem: the paid video can be fetched again. */
const fileStepAsync = <A>(write: () => Promise<A>, output: string) =>
	Effect.tryPromise({
		try: write,
		catch: (error) =>
			fail(
				"failed",
				`Couldn't write ${output}: ${error instanceof Error ? error.message : String(error)}`,
				"Free some disk space or fix the folder's permissions, then run it again: the request already paid for is fetched again without paying.",
			),
	});

/** A JPEG inline, as FAL takes a picture in any `*_url` field: it documents no upload call. */
export const jpegDataUri = (bytes: Uint8Array): string =>
	`data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;

/** Fails as `RequestEnded`: FAL finished the request without a result, so it never will. */
export const ended = (message: string) =>
	Effect.fail(failBecause(new RequestEnded({ message, fix: endedFix(FAL) })));

/** FAL's queue, from the provider's environment: the calls its image and clip layers share. */
export const falQueue = Effect.gen(function* () {
	const env = yield* ProviderEnv;
	const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
	// Reading a request again is harmless, so those calls retry a dropped connection. Submitting
	// is never retried: it pays. The timeout comes first so each attempt gets its own limit;
	// after the retry, it would bound all of them together. It covers only the wait for the
	// headers, so each body read below has a limit of its own.
	const reader = http.pipe(
		HttpClient.timeout(CHECK_TIMEOUT),
		HttpClient.retryTransient({ schedule: Schedule.exponential("200 millis"), times: 3 }),
	);

	const base = env.endpoints[FAL.id] ?? BASE_URL;
	// FAL's own queue counts too: a proxy in `base` can hand back FAL's addresses, and a request
	// saved before `base` changed must still be fetched, not paid for again.
	const falOrigins = new Set([base, BASE_URL].flatMap((url) => URL.parse(url)?.origin ?? []));
	/** The key goes only to FAL. A request's URLs come back from post.json, which can be edited. */
	const onlyToFal = (url: string) =>
		falOrigins.has(URL.parse(url)?.origin ?? "")
			? Effect.void
			: Effect.fail(
					fail(
						"usage",
						`The saved FAL request points at ${url}, which isn't FAL (${base}), so the key isn't sent there.`,
						"Undo the hand edit to this beat's saved request in post.json, or remove it to send a new request.",
					),
				);
	const signed = (key: Redacted.Redacted<string>) =>
		HttpClientRequest.setHeader("Authorization", `Key ${Redacted.value(key)}`);

	const read = <S extends Schema.Top>(key: Redacted.Redacted<string>, url: string, schema: S) =>
		HttpClientRequest.get(url).pipe(
			signed(key),
			reader.execute,
			Effect.flatMap((response) =>
				HttpClientResponse.schemaBodyJson(schema)(response).pipe(Effect.timeout(CHECK_TIMEOUT)),
			),
		);

	/**
	 * Asks every second until FAL is done with the request. A cap on this wait must fail as a
	 * `provider` error (resume later), never pass a last IN_QUEUE on as an ended request.
	 */
	const finalStatus = (key: Redacted.Redacted<string>, request: QueuedRequest) =>
		read(key, request.statusUrl, Status).pipe(
			Effect.repeat({
				schedule: Schedule.spaced("1 second"),
				while: ({ status }) => status === "IN_QUEUE" || status === "IN_PROGRESS",
			}),
			Effect.map(({ status }) => status),
		);

	/** Sends `body` to `endpoint`'s queue. Never retried: it pays. */
	const submit = Effect.fn("fal.submit")(function* (endpoint: string, body: object) {
		const key = yield* requireKey(env, FAL_KEY);
		const queued = yield* HttpClientRequest.post(`${base}/${endpoint}`).pipe(
			signed(key),
			HttpClientRequest.bodyJsonUnsafe(body),
			http.execute,
			Effect.flatMap(HttpClientResponse.schemaBodyJson(Submitted)),
			Effect.catch(providerFailure(FAL)),
		);
		return {
			requestId: queued.request_id,
			statusUrl: queued.status_url,
			responseUrl: queued.response_url,
		} satisfies QueuedRequest;
	});

	/** Waits for the request, then reads its result. FAL took the job on, so it may have billed it. */
	const result = Effect.fn("fal.result")(function* <S extends Schema.Top>(
		request: QueuedRequest,
		schema: S,
	) {
		const key = yield* requireKey(env, FAL_KEY);
		yield* onlyToFal(request.statusUrl);
		yield* onlyToFal(request.responseUrl);
		const status = yield* finalStatus(key, request).pipe(Effect.catch(readFailure(FAL)));
		if (status !== "COMPLETED") {
			return yield* ended(`FAL request ${request.requestId} ended as ${status}`);
		}
		return yield* read(key, request.responseUrl, schema).pipe(Effect.catch(readFailure(FAL)));
	});

	/** What FAL made, as bytes: for an image. */
	const download = (url: string) =>
		reader.get(url).pipe(
			Effect.flatMap((response) =>
				response.arrayBuffer.pipe(Effect.timeout(IMAGE_DOWNLOAD_TIMEOUT)),
			),
			Effect.map((bytes) => new Uint8Array(bytes)),
			Effect.catch(readFailure(FAL)),
		);

	/** What FAL made, streamed into `output`: a video is too big to hold in memory for nothing. */
	const downloadTo = (url: string, output: string) =>
		Effect.acquireUseRelease(
			fileStepAsync(() => open(output, "w"), output),
			(file) =>
				reader.get(url).pipe(
					Effect.flatMap((response) =>
						response.stream.pipe(
							Stream.runForEach((chunk) => fileStepAsync(() => file.write(chunk), output)),
						),
					),
					Effect.timeout(VIDEO_DOWNLOAD_TIMEOUT),
					// A file that can't be written is this machine's problem, not FAL's.
					Effect.catch((error) =>
						error instanceof ShortsError ? Effect.fail(error) : readFailure(FAL)(error),
					),
				),
			(file) => fileStepAsync(() => file.close(), output),
		);

	return { env, submit, result, download, downloadTo };
});
