// Image generation on FAL, through its queue (fal-queue.ts).

import { failBecause, NotSent } from "@shorts-studio/domain/errors";
import { IMAGE_SIZE } from "@shorts-studio/domain/manifest/image-size";
import type { Model } from "@shorts-studio/domain/models";
import { type ImageAsk, ImageMaker, type ImageMedia } from "@shorts-studio/usecases/images/ports";
import type { QueuedRequest } from "@shorts-studio/usecases/ports";
import { Effect, Layer, Schema } from "effect";
import { addressChecks } from "./env.ts";
import { FAL, FAL_KEY, falQueue, jpegDataUri, type WaitLimit, withoutMedia } from "./fal-queue.ts";

export { FAL_KEY };

/** How long a run waits for one image, queued or running, before it says to resume later. */
const IMAGE_WAIT: WaitLimit = "15 minutes";

/**
 * FAL's own models, priced from their pages on fal.ai. FLUX.1 is billed by the megapixel, rounded
 * up: 1344×2400 is 3.2 MP, billed as 4. The models that take reference pictures send them to an
 * endpoint of their own next to their text-to-image one.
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
		promptWords: 80,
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
		promptWords: 80,
	},
	// Billed by tokens: priced a little above fal's figure for a 1344×2400 image at `quality: high`,
	// so the reservation covers the bill. A higher quality costs several times more.
	"gpt-image-2.6": {
		provider: "fal",
		job: "image",
		endpoint: "openai/gpt-image-2.6/sunburst/text-to-image",
		billedBy: "image",
		usdPerUnit: 0.08,
		priceChecked: "2026-12-06",
		options: { quality: "high" },
		// OpenAI's own prompts end with exclusions ("no extra text, no watermarks").
		avoid: "exclude",
		reference: {
			endpoint: "openai/gpt-image-2.6/sunburst/edit",
			imageField: "image_urls",
			maxPictures: 16,
			usdPerPicture: 0.01,
		},
	},
	// It ignores `image_size`: the vertical shape and the price both come from these options.
	"flux-3.1": {
		provider: "fal",
		job: "image",
		endpoint: "blackforestlabs/flux-3.1/text-to-image",
		billedBy: "image",
		usdPerUnit: 0.06,
		priceChecked: "2026-12-06",
		options: { aspect_ratio: "9:16", resolution: "2k" },
		promptWords: 80,
		reference: {
			endpoint: "blackforestlabs/flux-3.1/edit-image",
			imageField: "image_urls",
			maxPictures: 10,
			usdPerPicture: 0,
		},
	},
	// Billed by tokens, priced above fal's figure as for GPT Image; ignores `image_size` like FLUX 3.1.
	"nano-banana-2.1": {
		provider: "fal",
		job: "image",
		endpoint: "google/nano-banana-2.1",
		billedBy: "image",
		usdPerUnit: 0.07,
		priceChecked: "2026-12-06",
		options: { aspect_ratio: "9:16", resolution: "2K" },
		avoid: "exclude",
		reference: {
			endpoint: "google/nano-banana-2.1/edit",
			imageField: "image_urls",
			maxPictures: 14,
			usdPerPicture: 0.005,
		},
	},
	// The default: Google counts a 2K image as 1,680 output tokens, $0.059 on fal, so $0.075 covers
	// medium thinking and the prompt too (docs/research/image-prompting.md). Same fields as 2.1.
	"nano-banana-3": {
		provider: "fal",
		job: "image",
		endpoint: "google/nano-banana-3",
		billedBy: "image",
		usdPerUnit: 0.075,
		priceChecked: "2026-12-11",
		options: { aspect_ratio: "9:16", resolution: "2K" },
		// Measured on 2026-12-11: told nothing, it drew signs and handwriting; told "no text",
		// none (docs/research/image-prompting.md).
		avoid: "exclude",
		reference: {
			endpoint: "google/nano-banana-3/edit",
			imageField: "image_urls",
			maxPictures: 14,
			usdPerPicture: 0.005,
		},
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

/**
 * Where a request goes and the fields its pictures add: the model's own endpoint without pictures,
 * else its reference endpoint with the pictures inline. Undefined when the model takes none.
 */
const targetOf = (
	model: Model,
	pictures: ImageAsk["pictures"],
): { readonly endpoint: string; readonly fields: Record<string, unknown> } | undefined => {
	if (pictures.length === 0) return { endpoint: model.endpoint, fields: {} };
	const reference = model.reference;
	if (reference === undefined) return undefined;
	return {
		endpoint: reference.endpoint ?? model.endpoint,
		fields: { [reference.imageField]: pictures.map(jpegDataUri) },
	};
};

/** Pictures for a model that takes none: refused here, before anything is sent or billed. */
const noReferences = (model: Model) =>
	failBecause(
		new NotSent({
			message: `${model.endpoint} takes no reference pictures, so nothing was sent.`,
			fix: "Nothing was sent, so nothing was counted. Choose a model that takes them (models list shows their picture price).",
		}),
	);

export const falLayer = Layer.effect(
	ImageMaker,
	Effect.gen(function* () {
		const queue = yield* falQueue;

		const submit = (model: Model, { prompt, negativePrompt, seed, pictures }: ImageAsk) =>
			Effect.suspend(() => {
				const target = targetOf(model, pictures);
				if (target === undefined) return Effect.fail(noReferences(model));
				return queue.submit(target.endpoint, {
					output_format: "jpeg",
					enable_safety_checker: true,
					// A model added in config.json can change the fields above…
					...model.options,
					// …but not these: the estimate and the reservation were made for one image of this
					// size from these pictures, and the seed, prompt and pictures are what a resumed or
					// rerolled beat is matched by.
					prompt,
					image_size: IMAGE_SIZE,
					seed,
					num_images: 1,
					...target.fields,
					...(model.negativePrompt === undefined || negativePrompt === undefined
						? {}
						: { [model.negativePrompt]: negativePrompt }),
				});
			});

		const result = Effect.fn("fal.result")(function* (request: QueuedRequest) {
			const answer = yield* queue.result(request, Result, IMAGE_WAIT);
			const url = answer.images[0]?.url;
			if (url === undefined || url === "") {
				return yield* withoutMedia(`FAL request ${request.requestId} returned no image`);
			}
			return { url, flagged: isFlagged(answer) } satisfies ImageMedia;
		});

		return ImageMaker.of({
			provider: FAL.id,
			keys: [FAL_KEY],
			checks: Effect.succeed(addressChecks(queue.env, FAL.id)),
			models: FAL_MODELS,
			defaultModel: "nano-banana-3",
			submit,
			result,
			download: (media: ImageMedia) => queue.download(media.url),
		});
	}),
);
