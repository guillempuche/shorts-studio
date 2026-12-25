// What every image-to-video provider must do, as a test suite. A provider's test file runs it
// with a harness that builds the provider in each state; the in-memory fake runs it too, so the
// fake the use-case tests rely on can't drift from the real providers. Only tests import this file.

import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Model, price } from "@shorts-studio/domain/models";
import type { QueuedRequest } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { ClipAsk, ClipMaker } from "../render/ports.ts";
import { defaultModelOf } from "./models.ts";

export interface ClipMakerHarness {
	/**
	 * The provider, with its service answering every request with a video, by giving up on it
	 * without billing it, by losing it after it may have billed it, by refusing it with an HTTP 4xx, or without saying whether it took it on (a 5xx, or a dropped
	 * connection), or out of reach (a local port that was just closed), and with or without its
	 * API key set.
	 */
	readonly make: (setup: {
		readonly answer: "video" | "ended" | "gone" | "refused" | "unknown" | "unreachable";
		readonly withKey: boolean;
	}) => Promise<ClipMaker["Service"]>;
}

/** A still to animate and where its video goes, in a folder of their own. */
const askFor = (
	maker: ClipMaker["Service"],
): { readonly ask: ClipAsk; readonly output: string } => {
	const dir = mkdtempSync(join(tmpdir(), "clip-contract-"));
	const image = join(dir, "still.jpg");
	writeFileSync(image, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
	const seconds = defaultModelOf(maker).clip?.lengths[0] ?? 5;
	return { ask: { image, prompt: "the camera drifts in", seconds }, output: join(dir, "clip.mp4") };
};

/** A request's video written to `output`, as a use case fetches it: where it is, then the file. */
const collect = (maker: ClipMaker["Service"], request: QueuedRequest, output: string) =>
	maker.result(request).pipe(Effect.flatMap((media) => maker.download(media, output)));

export const clipMakerContract = (name: string, harness: ClipMakerHarness): void => {
	describe(`${name}, as a clip provider`, () => {
		it("should offer whole clip models of its own, each with the lengths it makes", async () => {
			// GIVEN the provider
			const maker = await harness.make({ answer: "video", withKey: true });

			// THEN its default model is one of its own
			expect(Object.keys(maker.models)).toContain(maker.defaultModel);
			// AND each is a whole clip model of this provider, priced by the second, with lengths
			for (const [modelName, model] of Object.entries(maker.models)) {
				expect(Schema.is(Model)(model), modelName).toBe(true);
				expect(model.provider, modelName).toBe(maker.provider);
				expect(model.job, modelName).toBe("clip");
				expect(model.clip?.lengths.length, modelName).toBeGreaterThan(0);
				expect(price(model, 5).usd, modelName).toBeGreaterThan(0);
			}
		});

		it("should write the video of a request it accepted to the file asked for", async () => {
			// GIVEN a provider whose service makes the video
			const maker = await harness.make({ answer: "video", withKey: true });
			const { ask, output } = askFor(maker);

			// WHEN a clip is submitted, then collected
			await Effect.runPromise(
				maker
					.submit(defaultModelOf(maker), ask)
					.pipe(Effect.flatMap((request) => collect(maker, request, output))),
			);

			// THEN the video is in the file
			expect(statSync(output).size).toBeGreaterThan(0);
		});

		it("should end a request the service gave up on, so it isn't waited on again", async () => {
			// GIVEN a provider whose service gives up on every request
			const maker = await harness.make({ answer: "ended", withKey: true });
			const { ask, output } = askFor(maker);

			// WHEN a clip is submitted, then collected
			const error = await Effect.runPromise(
				Effect.flip(
					maker
						.submit(defaultModelOf(maker), ask)
						.pipe(Effect.flatMap((request) => collect(maker, request, output))),
				),
			);

			// THEN it fails with reason RequestEnded, a provider failure
			expect(error.reason._tag).toBe("RequestEnded");
			expect(error.code).toBe("provider");
		});

		it("should report a request the service no longer has as RequestGone, which may have billed", async () => {
			// GIVEN a provider whose service no longer has any request's result
			const maker = await harness.make({ answer: "gone", withKey: true });
			const { ask, output } = askFor(maker);

			// WHEN a clip is submitted, then collected
			const error = await Effect.runPromise(
				Effect.flip(
					maker
						.submit(defaultModelOf(maker), ask)
						.pipe(Effect.flatMap((request) => collect(maker, request, output))),
				),
			);

			// THEN it fails with reason RequestGone, so its reservation stays counted
			expect(error.reason._tag).toBe("RequestGone");
			expect(error.code).toBe("provider");
		});

		it.each([
			["refused", "Refused"],
			["unknown", "ProviderFailed"],
			["unreachable", "NotSent"],
		] as const)("should report a %s submit as %s", async (answer, reason) => {
			// GIVEN a provider whose service answers that way
			const maker = await harness.make({ answer, withKey: true });

			// WHEN a clip is submitted
			const error = await Effect.runPromise(
				Effect.flip(maker.submit(defaultModelOf(maker), askFor(maker).ask)),
			);

			// THEN the reason says whether anything may have been billed
			expect(error.reason._tag).toBe(reason);
			expect(error.code).toBe("provider");
		});

		it("should say which key to set when its key is missing", async (test) => {
			// GIVEN the provider without its key
			const maker = await harness.make({ answer: "video", withKey: false });
			// A provider that needs no key can't miss one.
			if (maker.keys.length === 0) test.skip();

			// WHEN a clip is submitted
			const error = await Effect.runPromise(
				Effect.flip(maker.submit(defaultModelOf(maker), askFor(maker).ask)),
			);

			// THEN it fails with missing-key, naming the key
			expect(error.code).toBe("missing-key");
			expect(error.message).toContain(maker.keys[0]?.env);
		});
	});
};
