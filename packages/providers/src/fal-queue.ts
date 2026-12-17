// FAL's queue API (docs.fal.ai, "Queue API"), shared by its image and clip models: submit a
// request, ask until it's done, read its result, download what it made.
//
// Submitting and collecting are separate calls on purpose. The use case saves the request's
// status and result URLs before waiting, so a run that is cut short picks up the same request
// next time instead of paying for a new one. It saves where the media is, too, once the result is
// read: FAL keeps a result 1 hour (6 minutes once it's 10 KB or more), its media for days.
//
// FAL reports a request that failed or was cancelled as COMPLETED, then answers its result with
// the model's error. Which error decides the bill: FAL never bills a server error (5xx), may bill
// a rejected input (422), and may have done work on a cancelled one (499).

import { open } from "node:fs/promises";
import {
	fail,
	failBecause,
	ProviderFailed,
	type Reason,
	RequestEnded,
	RequestGone,
	ShortsError,
} from "@shorts-studio/domain/errors";

import { requireKey } from "@shorts-studio/usecases/inputs";
import type { QueuedRequest } from "@shorts-studio/usecases/ports";
import type { KeySpec } from "@shorts-studio/usecases/run-context";
import { type Duration, Effect, Redacted, Schedule, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import {
	endedFix,
	failureOf,
	type PaidService,
	ProviderEnv,
	type Reply,
	reasonOf,
	replyOf,
} from "./env.ts";
import { FAL_ERRORS, type FalSaid, rejectionFix } from "./fal-errors.ts";

export const FAL_KEY: KeySpec = { env: "FAL_KEY", keychain: "fal-key" };
export const FAL: PaidService = { id: "fal", name: "FAL", key: FAL_KEY };
const BASE_URL = "https://queue.fal.run";

/** How long one check on a request may take before it counts as a dropped connection. */
const CHECK_TIMEOUT = "30 seconds";
/** How long a finished image may take to download. */
const IMAGE_DOWNLOAD_TIMEOUT = "2 minutes";
/** How long a finished video may take to download: it's many times an image's size. */
const VIDEO_DOWNLOAD_TIMEOUT = "5 minutes";
/** How often a request still waiting is checked on. */
const CHECK_EVERY = "1 second";

/** How long, in all, a run waits for one request to finish, as the fix says it: "15 minutes". */
export type WaitLimit = `${number} ${"minutes" | "millis"}`;

const Submitted = Schema.Struct({
	request_id: Schema.String,
	status_url: Schema.String,
	response_url: Schema.String,
});
const Status = Schema.Struct({
	status: Schema.String,
	/** How many requests are ahead of it, while it's IN_QUEUE. */
	queue_position: Schema.optionalKey(Schema.NullOr(Schema.Number)),
	/** Set only when the request failed: then its result answers with the model's error. */
	error: Schema.optionalKey(Schema.NullOr(Schema.String)),
	error_type: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
type Status = typeof Status.Type;

const isRunning = ({ status }: Status): boolean =>
	status === "IN_QUEUE" || status === "IN_PROGRESS";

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

/** FAL keeps a finished result only so long, so every resume must come soon. */
const WITHIN_THE_HOUR = "Check on it within the hour: FAL keeps a finished result only that long.";

/** Fails as `RequestGone`: FAL answered without media, a success it may have billed. */
export const withoutMedia = (message: string) =>
	Effect.fail(
		failBecause(
			new RequestGone({
				message,
				fix: "Its cost stays counted: FAL may bill an answer without media.",
			}),
		),
	);

/**
 * Why a request FAL took on can't be fetched, from its result's error reply and its last status.
 * Only FAL's own shapes count: a proxy's 404 or a queue hiccup must not drop a paid result.
 */
const resultReason = (
	request: QueuedRequest,
	status: Status | undefined,
	reply: Reply<FalSaid>,
): Reason => {
	const id = request.requestId;
	const reportedFailed = status?.error !== undefined && status.error !== null;
	if (reply._tag === "Answered") {
		const { said } = reply;
		const words = said?.words || status?.error || "no details";
		const named = `${words}${said?.code === undefined ? "" : ` (${said.code})`}`;
		const httpStatus = reply.status;
		// After the status call's own NOT_FOUND, any 404 confirms it; else only FAL's error shape.
		if (httpStatus === 404 && (status === undefined || said?.falShape === true)) {
			return new RequestGone({
				message: `FAL no longer has request ${id}: it keeps a result 1 hour (6 minutes once it's 10 KB or more), or FAL_KEY now belongs to another FAL account.`,
				fix: "Its cost stays counted.",
			});
		}
		if (httpStatus === 422) {
			return new RequestGone({
				message: `FAL's model rejected request ${id}: ${words}`,
				fix: `Its cost stays counted. ${rejectionFix(said ?? { words })}`,
			});
		}
		if (httpStatus === 499) {
			return new RequestGone({
				message: `FAL request ${id} was cancelled: ${words}`,
				fix: "Its cost stays counted: something outside shorts-studio cancelled it, and FAL may have billed the work done.",
			});
		}
		// Only the model's own error shape proves FAL failed it: its queue's 5xx says nothing.
		if (httpStatus >= 500 && said?.modelsAnswer === true) {
			return new RequestEnded({
				message: `FAL's model failed request ${id}: ${named}`,
				fix: endedFix(FAL),
			});
		}
		// A key, timeout or rate-limit answer is about this call, not the model's verdict.
		if (
			httpStatus >= 400 &&
			httpStatus < 500 &&
			reportedFailed &&
			![401, 403, 408, 429].includes(httpStatus)
		) {
			return new RequestGone({
				message: `FAL's model failed request ${id}: ${named}`,
				fix: "Its cost stays counted: FAL may bill a request its model failed on.",
			});
		}
	}
	return resumable(reasonOf(FAL, "read", reply, FAL_ERRORS));
};

/** A reason for a request still saved, saying to check on it before FAL forgets the result. */
const resumable = (reason: Reason): Reason =>
	reason._tag === "ProviderFailed"
		? new ProviderFailed({
				message: reason.message,
				fix: `${reason.fix} ${WITHIN_THE_HOUR}`,
				...(reason.nextSteps === undefined ? {} : { nextSteps: reason.nextSteps }),
			})
		: reason;

/** A request still waiting once the run's wait is over: resumable, while FAL keeps it. */
const stillWaiting = (request: QueuedRequest, last: Status, waited: WaitLimit) =>
	failBecause(
		new ProviderFailed({
			message: `FAL request ${request.requestId} is still ${last.status} after ${waited}${
				typeof last.queue_position === "number"
					? ` (place ${last.queue_position} in the queue)`
					: ""
			}.`,
			fix: `FAL took this request on, so its cost stays counted. FAL runs only a few of an account's requests at once (2 on a new account) and queues the rest. ${WITHIN_THE_HOUR}`,
		}),
	);

/** A download that failed for now: the media's address is saved, so a new run fetches it free. */
const downloadLater = (message: string) =>
	failBecause(
		new ProviderFailed({
			message,
			fix: "FAL took this request on, so its cost stays counted. Check the connection, then run it again: it downloads the same media without paying again.",
		}),
	);

/** Media FAL no longer serves, which it may have billed. */
const mediaGone = (url: string) =>
	failBecause(
		new RequestGone({
			message: `FAL no longer has the media at ${url}.`,
			fix: "Its cost stays counted.",
		}),
	);

/** The HTTP status of a reply that failed, if it was answered. */
const answeredStatus = (reply: Reply<FalSaid>): number | undefined =>
	reply._tag === "Answered" ? reply.status : undefined;

/**
 * FAL's queue, from the provider's environment: the calls its image and clip layers share.
 * `checkEvery` is how often a waiting request is checked on; tests shorten it.
 */
export const makeFalQueue = ({ checkEvery = CHECK_EVERY }: { checkEvery?: Duration.Input } = {}) =>
	Effect.gen(function* () {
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

		/** Says once where a waiting request stands in FAL's queue, each time that changes. */
		const logPosition = (request: QueuedRequest) => {
			let lastLogged: number | undefined;
			return ({ queue_position: position }: Status) =>
				Effect.sync(() => {
					if (typeof position !== "number" || position === lastLogged) return;
					lastLogged = position;
					env.log(`FAL request ${request.requestId}: place ${position} in FAL's queue`);
				});
		};

		/**
		 * Asks until FAL is done with the request or `waitAtMost` has passed, and returns the last
		 * status. A last IN_QUEUE is never passed on as an ended request: the caller fails it as
		 * resumable.
		 */
		const lastStatus = (
			key: Redacted.Redacted<string>,
			request: QueuedRequest,
			waitAtMost: WaitLimit,
		) =>
			read(key, request.statusUrl, Status).pipe(
				Effect.tap(logPosition(request)),
				Effect.repeat({
					schedule: Schedule.spaced(checkEvery).pipe(Schedule.upTo({ duration: waitAtMost })),
					while: isRunning,
				}),
			);

		/** Sends `body` to `endpoint`'s queue. Never retried: it pays. */
		const submit = Effect.fn("fal.submit")(function* (endpoint: string, body: object) {
			const key = yield* requireKey(env, FAL_KEY);
			const queued = yield* HttpClientRequest.post(`${base}/${endpoint}`).pipe(
				signed(key),
				HttpClientRequest.bodyJsonUnsafe(body),
				http.execute,
				Effect.flatMap(HttpClientResponse.schemaBodyJson(Submitted)),
				Effect.catch(failureOf(FAL, "send", FAL_ERRORS)),
			);
			return {
				requestId: queued.request_id,
				statusUrl: queued.status_url,
				responseUrl: queued.response_url,
			} satisfies QueuedRequest;
		});

		/**
		 * Waits for the request, at most `waitAtMost`, then reads its result. FAL took the job on,
		 * so it may have billed it. A status FAL answers NOT_FOUND still reads the result once: only
		 * that answer says whether it's gone.
		 */
		const result = Effect.fn("fal.result")(function* <S extends Schema.Top>(
			request: QueuedRequest,
			schema: S,
			waitAtMost: WaitLimit,
		) {
			const key = yield* requireKey(env, FAL_KEY);
			yield* onlyToFal(request.statusUrl);
			yield* onlyToFal(request.responseUrl);
			const status = yield* lastStatus(key, request, waitAtMost).pipe(
				Effect.catch((error) =>
					replyOf(FAL_ERRORS)(error).pipe(
						Effect.flatMap((reply) =>
							reply._tag === "Answered" && reply.status === 404 && reply.said?.notFound === true
								? Effect.succeed(undefined)
								: Effect.fail(failBecause(resumable(reasonOf(FAL, "read", reply, FAL_ERRORS)))),
						),
					),
				),
			);
			if (status !== undefined && isRunning(status)) {
				return yield* stillWaiting(request, status, waitAtMost);
			}
			return yield* read(key, request.responseUrl, schema).pipe(
				Effect.catch((error) =>
					replyOf(FAL_ERRORS)(error).pipe(
						Effect.flatMap((reply) =>
							Effect.fail(failBecause(resultReason(request, status, reply))),
						),
					),
				),
			);
		});

		/** Fails a download as gone when FAL no longer serves the media, else as a read. */
		const downloadFailure = (url: string) => (error: unknown) =>
			replyOf(FAL_ERRORS)(error).pipe(
				Effect.flatMap((reply) => {
					const httpStatus = answeredStatus(reply);
					// Downloads carry no key, so a 401 or 403 also means the media isn't public any more.
					return Effect.fail(
						httpStatus === 401 || httpStatus === 403 || httpStatus === 404 || httpStatus === 410
							? mediaGone(url)
							: downloadLater(reply.message),
					);
				}),
			);

		/** What FAL made, as bytes: for an image. */
		const download = (url: string) =>
			reader.get(url).pipe(
				Effect.flatMap((response) =>
					response.arrayBuffer.pipe(Effect.timeout(IMAGE_DOWNLOAD_TIMEOUT)),
				),
				Effect.map((bytes) => new Uint8Array(bytes)),
				Effect.catch(downloadFailure(url)),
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
							error instanceof ShortsError ? Effect.fail(error) : downloadFailure(url)(error),
						),
					),
				(file) => fileStepAsync(() => file.close(), output),
			);

		return { env, submit, result, download, downloadTo };
	});

/** FAL's queue, checking on a waiting request every second. */
export const falQueue = makeFalQueue();
