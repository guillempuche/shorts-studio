// What every image provider must do, as a test suite. A provider's test file runs it with a
// harness that builds the provider in each state; the in-memory fake runs it too, so the fake
// the use-case tests rely on can't drift from the real providers. Only tests import this file.

import { imageAmount, Model, price } from "@shorts-studio/domain/models";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { ImageMaker, ImageRequest } from "../images/ports.ts";
import { defaultModelOf } from "./models.ts";

export interface ImageMakerHarness {
	/**
	 * The provider, with its service answering every request with an image, with an image its
	 * safety checker flagged, by giving up on it without billing it, by losing it after it may
	 * have billed it (its result expired), by refusing it with an HTTP 4xx, or without
	 * saying whether it took it on (a 5xx, or a dropped connection), or out of reach (a local port
	 * that was just closed), and with or without its API key set.
	 */
	readonly make: (setup: {
		readonly answer: "image" | "flagged" | "ended" | "gone" | "refused" | "unknown" | "unreachable";
		readonly withKey: boolean;
	}) => Promise<ImageMaker["Service"]>;
}

/** Two small JPEG-shaped pictures: the contract checks only that they go, not what they show. */
const PICTURES = [Uint8Array.of(0xff, 0xd8, 0xff, 1), Uint8Array.of(0xff, 0xd8, 0xff, 2)];

/** One of the provider's models that takes reference pictures, or one that takes none. */
const modelWhere = (maker: ImageMaker["Service"], takesPictures: boolean): Model | undefined =>
	Object.values(maker.models).find((model) => (model.reference !== undefined) === takesPictures);

/** A request's image, as a use case fetches it: where it is, then its bytes. */
const collect = (maker: ImageMaker["Service"], request: ImageRequest) =>
	maker
		.result(request)
		.pipe(
			Effect.flatMap((media) =>
				maker.download(media).pipe(Effect.map((bytes) => ({ bytes, flagged: media.flagged }))),
			),
		);

export const imageMakerContract = (name: string, harness: ImageMakerHarness): void => {
	describe(`${name}, as an image provider`, () => {
		it("should offer whole image models of its own, with its default among them", async () => {
			// GIVEN the provider
			const maker = await harness.make({ answer: "image", withKey: true });

			// THEN its default model is one of its own
			expect(Object.keys(maker.models)).toContain(maker.defaultModel);
			// AND each of its models is a whole image model of this provider, with a real price
			for (const [modelName, model] of Object.entries(maker.models)) {
				expect(Schema.is(Model)(model), modelName).toBe(true);
				expect(model.provider, modelName).toBe(maker.provider);
				expect(model.job, modelName).toBe("image");
				expect(price(model, imageAmount(model)).usd, modelName).toBeGreaterThan(0);
			}
		});

		it("should return the image for a request it accepted", async () => {
			// GIVEN a provider whose service makes the image
			const maker = await harness.make({ answer: "image", withKey: true });

			// WHEN an image is submitted, then collected
			const image = await Effect.runPromise(
				maker
					.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] })
					.pipe(Effect.flatMap((request) => collect(maker, request))),
			);

			// THEN it comes back as bytes, not flagged
			expect(image.bytes.length).toBeGreaterThan(0);
			expect(image.flagged).toBe(false);
		});

		it("should return an image its safety checker flagged, with the flag", async () => {
			// GIVEN a provider whose service flags the image it makes
			const maker = await harness.make({ answer: "flagged", withKey: true });

			// WHEN an image is submitted, then collected
			const image = await Effect.runPromise(
				maker
					.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] })
					.pipe(Effect.flatMap((request) => collect(maker, request))),
			);

			// THEN the image still comes back, since it's paid for, flagged
			expect(image.bytes.length).toBeGreaterThan(0);
			expect(image.flagged).toBe(true);
		});

		it("should make an image from reference pictures with a model that takes them", async (test) => {
			// GIVEN a provider whose service makes the image, and one of its models that takes pictures
			const maker = await harness.make({ answer: "image", withKey: true });
			const model = modelWhere(maker, true);
			if (model === undefined) test.skip();

			// WHEN an image is submitted with two pictures, then collected
			const image = await Effect.runPromise(
				maker
					.submit(model as Model, { prompt: "the woman in image 1", seed: 7, pictures: PICTURES })
					.pipe(Effect.flatMap((request) => collect(maker, request))),
			);

			// THEN it comes back as bytes
			expect(image.bytes.length).toBeGreaterThan(0);
		});

		it("should refuse pictures for a model that takes none as NotSent, which billed nothing", async (test) => {
			// GIVEN a provider and one of its models that takes no reference pictures
			const maker = await harness.make({ answer: "image", withKey: true });
			const model = modelWhere(maker, false);
			if (model === undefined) test.skip();

			// WHEN an image is submitted with pictures
			const error = await Effect.runPromise(
				Effect.flip(
					maker.submit(model as Model, { prompt: "a red door", seed: 7, pictures: PICTURES }),
				),
			);

			// THEN it fails with reason NotSent, so its reservation is freed
			expect(error.reason._tag).toBe("NotSent");
		});

		it("should end a request the service gave up on, so it isn't waited on again", async () => {
			// GIVEN a provider whose service gives up on every request
			const maker = await harness.make({ answer: "ended", withKey: true });

			// WHEN an image is submitted, then collected
			const error = await Effect.runPromise(
				Effect.flip(
					maker
						.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] })
						.pipe(Effect.flatMap((request) => collect(maker, request))),
				),
			);

			// THEN it fails with reason RequestEnded, a provider failure
			expect(error.reason._tag).toBe("RequestEnded");
			expect(error.code).toBe("provider");
		});

		it("should report a request the service no longer has as RequestGone, which may have billed", async () => {
			// GIVEN a provider whose service no longer has any request's result
			const maker = await harness.make({ answer: "gone", withKey: true });

			// WHEN an image is submitted, then collected
			const error = await Effect.runPromise(
				Effect.flip(
					maker
						.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] })
						.pipe(Effect.flatMap((request) => collect(maker, request))),
				),
			);

			// THEN it fails with reason RequestGone, so its reservation stays counted
			expect(error.reason._tag).toBe("RequestGone");
			expect(error.code).toBe("provider");
		});

		it("should report a request the service refuses as Refused, which billed nothing", async () => {
			// GIVEN a provider whose service refuses every request
			const maker = await harness.make({ answer: "refused", withKey: true });

			// WHEN an image is submitted
			const error = await Effect.runPromise(
				Effect.flip(
					maker.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] }),
				),
			);

			// THEN it fails with reason Refused, a provider failure, so its reservation is freed
			expect(error.reason._tag).toBe("Refused");
			expect(error.code).toBe("provider");
		});

		it("should leave a submit with an unknown outcome as ProviderFailed, never Refused", async () => {
			// GIVEN a provider whose service may have taken the job on without saying so
			const maker = await harness.make({ answer: "unknown", withKey: true });

			// WHEN an image is submitted
			const error = await Effect.runPromise(
				Effect.flip(
					maker.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] }),
				),
			);

			// THEN it fails with reason ProviderFailed, so its reservation stays counted
			expect(error.reason._tag).toBe("ProviderFailed");
			expect(error.code).toBe("provider");
		});

		it("should report a service that can't be reached as NotSent, which billed nothing", async () => {
			// GIVEN a provider whose service can't be reached from this machine
			const maker = await harness.make({ answer: "unreachable", withKey: true });

			// WHEN an image is submitted
			const error = await Effect.runPromise(
				Effect.flip(
					maker.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] }),
				),
			);

			// THEN it fails with reason NotSent, a provider failure, so its reservation is freed
			expect(error.reason._tag).toBe("NotSent");
			expect(error.code).toBe("provider");
		});

		it("should say which key to set when its key is missing", async (test) => {
			// GIVEN the provider without its key
			const maker = await harness.make({ answer: "image", withKey: false });
			// A provider that needs no key can't miss one.
			if (maker.keys.length === 0) test.skip();

			// WHEN an image is submitted
			const error = await Effect.runPromise(
				Effect.flip(
					maker.submit(defaultModelOf(maker), { prompt: "a red door", seed: 7, pictures: [] }),
				),
			);

			// THEN it fails with missing-key, naming the key
			expect(error.code).toBe("missing-key");
			expect(error.message).toContain(maker.keys[0]?.env);
		});
	});
};
