// Image generation on FAL, through its queue (fal-queue.ts).

import { IMAGE_SIZE } from "@shorts-studio/domain/direction";
import type { Model } from "@shorts-studio/domain/models";
import { ImageMaker, type QueuedRequest } from "@shorts-studio/usecases/ports";
import { Effect, Layer, Schema } from "effect";
import { addressChecks } from "./env.ts";
import { ended, FAL, FAL_KEY, falQueue } from "./fal-queue.ts";

export { FAL_KEY };

/**
 * FAL's own models, priced from their pages on fal.ai. FAL bills each image by the megapixel,
 * rounded up: 1344×2400 is 3.2 MP, billed as 4.
 */
export const FAL_MODELS = {
	"flux-schnell": {
		provider: "fal",
		job: "image",
		endpoint: "fal-ai/flux/schnell",
		billedBy: "megapixel",
		usdPerUnit: 0.003,
		roundUp: true,
		priceChecked: "2026-11-07",
		options: { num_inference_steps: 4 },
	},
	"flux-dev": {
		provider: "fal",
		job: "image",
		endpoint: "fal-ai/flux/dev",
		billedBy: "megapixel",
		usdPerUnit: 0.025,
		roundUp: true,
		priceChecked: "2026-11-07",
		options: { num_inference_steps: 28 },
	},
} satisfies Record<string, Model>;

const Result = Schema.Struct({
	images: Schema.Array(Schema.Struct({ url: Schema.String })),
	// Read loosely: the image is paid for by now, and a strict decode would fail every fetch of it.
	has_nsfw_concepts: Schema.optionalKey(Schema.Unknown),
});

/**
 * Whether FAL's safety checker flagged the one image asked for, which it then returns black
 * (docs/research/image-safety.md). Anything but `true` in the first entry counts as not flagged.
 */
const isFlagged = (result: typeof Result.Type): boolean => {
	const flags = result.has_nsfw_concepts;
	return Array.isArray(flags) && flags[0] === true;
};

export const falLayer = Layer.effect(
	ImageMaker,
	Effect.gen(function* () {
		const queue = yield* falQueue;

		const submit = (model: Model, prompt: string, seed: number) =>
			queue.submit(model.endpoint, {
				output_format: "jpeg",
				enable_safety_checker: true,
				// A model added in config.json can change the fields above…
				...model.options,
				// …but not these: the estimate and the reservation were made for one image of this
				// size, and the seed and prompt are what a resumed or rerolled beat is matched by.
				prompt,
				image_size: IMAGE_SIZE,
				seed,
				num_images: 1,
			});

		const collect = Effect.fn("fal.collect")(function* (request: QueuedRequest) {
			const result = yield* queue.result(request, Result);
			const url = result.images[0]?.url;
			if (url === undefined) {
				return yield* ended(`FAL request ${request.requestId} returned no image`);
			}
			const bytes = yield* queue.download(url);
			return { bytes, flagged: isFlagged(result) };
		});

		return ImageMaker.of({
			provider: FAL.id,
			keys: [FAL_KEY],
			checks: Effect.succeed(addressChecks(queue.env, FAL.id)),
			models: FAL_MODELS,
			defaultModel: "flux-schnell",
			submit,
			collect,
		});
	}),
);
