// An image-to-video provider in memory, for use case tests. Its videos are text files that say
// how long they are, which the fake clip tools read back as the video's length.

import { writeFileSync } from "node:fs";
import { fail, failBecause, RequestEnded, RequestGone } from "@shorts-studio/domain/errors";
import type { Model } from "@shorts-studio/domain/models";
import { Effect, Latch } from "effect";
import type { QueuedRequest } from "../ports.ts";
import type { ClipAsk, ClipMaker } from "../render/ports.ts";
import type { KeySpec } from "../run-context.ts";
import { paidCallFailure } from "./fakes.ts";

/** The first line of a fake video, then its length in seconds. */
export const FAKE_VIDEO = "fake-video";

/** The length a fake video says it has, or undefined for any other file. */
export const fakeVideoSeconds = (content: string): number | undefined => {
	const [kind, seconds] = content.split("\n");
	return kind === FAKE_VIDEO ? Number(seconds) : undefined;
};

export const FAKE_CLIP_MODELS = {
	"fake-motion": {
		provider: "fake-clips",
		job: "clip",
		endpoint: "fake/motion",
		billedBy: "second",
		usdPerUnit: 0.1,
		priceChecked: "2026-11-01",
		clip: { lengths: [5, 10], imageField: "image_url", lengthAs: "text" },
	},
	"fake-short": {
		provider: "fake-clips",
		job: "clip",
		endpoint: "fake/short",
		billedBy: "second",
		usdPerUnit: 0.05,
		priceChecked: "2026-11-01",
		clip: { lengths: [3, 4], imageField: "image_url", lengthAs: "number" },
	},
} satisfies Record<string, Model>;

export type FakeClipMaker = ClipMaker["Service"] & {
	/** Every paid request, in the order it was sent. */
	readonly submits: Array<{ readonly endpoint: string } & ClipAsk>;
	/**
	 * How the fake answers, read on every call: with the video; never, so a run can be interrupted
	 * while it waits; by ending the request (nothing billed); as gone (over, maybe billed); or, on
	 * submit, refused (a 4xx), dropped (outcome unknown) or unreachable (never sent). When held,
	 * submits wait for `letGo()`.
	 */
	answer: "video" | "never" | "ended" | "gone" | "refused" | "dropped" | "unreachable" | "held";
	/** How much shorter than asked each video comes back, in seconds. */
	shortBySec: number;
	/** How many `result` calls are waiting because `answer` was "never". */
	waits: number;
	/** How many `result` calls were made: a download from saved media makes none. */
	results: number;
	/** How many downloads fail next, as a dropped connection does, before they work again. */
	downloadFails: number;
	/** Lets held submits answer. */
	letGo: () => void;
};

/** A clip provider in memory. It only collects requests it was sent. */
export const fakeClipMaker = (
	options: { readonly keys?: ReadonlyArray<KeySpec> } = {},
): FakeClipMaker => {
	const gate = Latch.makeUnsafe(false);
	const sentOf = (request: QueuedRequest) =>
		maker.submits[Number(request.requestId.slice("clip-".length)) - 1];
	const maker: FakeClipMaker = {
		provider: "fake-clips",
		keys: options.keys ?? [],
		checks: Effect.succeed([]),
		models: FAKE_CLIP_MODELS,
		defaultModel: "fake-motion",
		submits: [],
		answer: "video",
		shortBySec: 0,
		waits: 0,
		results: 0,
		downloadFails: 0,
		letGo: () => {
			Latch.openUnsafe(gate);
		},
		submit: (model, ask) =>
			Effect.suspend(() => {
				maker.submits.push({ endpoint: model.endpoint, ...ask });
				if (
					maker.answer === "refused" ||
					maker.answer === "dropped" ||
					maker.answer === "unreachable"
				) {
					return Effect.fail(paidCallFailure(maker.answer));
				}
				const requestId = `clip-${maker.submits.length}`;
				const request: QueuedRequest = {
					requestId,
					statusUrl: `memory://${requestId}/status`,
					responseUrl: `memory://${requestId}`,
				};
				return maker.answer === "held"
					? gate.await.pipe(Effect.as(request))
					: Effect.succeed(request);
			}),
		result: (request) =>
			Effect.suspend(() => {
				maker.results++;
				const sent = sentOf(request);
				if (sent === undefined) {
					return Effect.fail(fail("provider", `No request ${request.requestId}.`, "Submit it."));
				}
				switch (maker.answer) {
					case "never":
						maker.waits++;
						return Effect.never;
					case "ended":
						return Effect.fail(
							failBecause(
								new RequestEnded({
									message: `Request ${request.requestId} failed.`,
									fix: "Submit a new request.",
								}),
							),
						);
					case "gone":
						return Effect.fail(
							failBecause(
								new RequestGone({
									message: `Request ${request.requestId} expired.`,
									fix: "A new request pays again.",
								}),
							),
						);
					default:
						return Effect.succeed({ url: `memory://${request.requestId}/video` });
				}
			}),
		download: (media, output) =>
			Effect.suspend(() => {
				const requestId = media.url.slice("memory://".length).split("/")[0] ?? "";
				const sent = sentOf({ requestId, statusUrl: "", responseUrl: "" });
				if (sent === undefined) {
					return Effect.fail(fail("provider", `No video at ${media.url}.`, "Submit it."));
				}
				if (maker.downloadFails > 0) {
					maker.downloadFails--;
					return Effect.fail(fail("provider", "The download dropped.", "Run it again."));
				}
				return Effect.sync(() =>
					writeFileSync(
						output,
						`${FAKE_VIDEO}\n${sent.seconds - maker.shortBySec}\n${requestId}\n`,
					),
				);
			}),
	};
	return maker;
};
