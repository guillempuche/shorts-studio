// Image-to-video on FAL, through its queue (fal-queue.ts), for `clip animate`. It shares FAL's
// key and its request slots with the image models.
//
// The models differ in the field that takes the image and in how they write a length, so each
// says so as data (`clip`): a model added in config.json needs no code.

import { readFile } from "node:fs/promises";
import { fail } from "@shorts-studio/domain/errors";
import type { ClipRequestShape } from "@shorts-studio/domain/manifest/model-settings";
import type { Model } from "@shorts-studio/domain/models";
import type { QueuedRequest } from "@shorts-studio/usecases/ports";
import { type ClipAsk, ClipMaker, type ClipMedia } from "@shorts-studio/usecases/render/ports";
import { Effect, Layer, Schema } from "effect";
import { addressChecks } from "./env.ts";
import { FAL, FAL_KEY, falQueue, jpegDataUri, type WaitLimit, withoutMedia } from "./fal-queue.ts";

/** Every whole second from `from` to `to`, for models that make any length in a range. */
const everySecond = (from: number, to: number): [number, ...Array<number>] => [
	from,
	...Array.from({ length: to - from }, (_, i) => from + i + 1),
];

/**
 * FAL's own image-to-video models, priced per second of video with its sound off, from their
 * pages on fal.ai. Each asks for no sound: the clip is muted in the draft, and some models bill
 * more for it.
 */
export const FAL_VIDEO_MODELS = {
	"kling-v3-standard": {
		provider: "fal",
		job: "clip",
		endpoint: "fal-ai/kling-video/v3/standard/image-to-video",
		billedBy: "second",
		usdPerUnit: 0.084,
		roundUp: true,
		priceChecked: "2026-12-05",
		options: { generate_audio: false },
		clip: { lengths: everySecond(3, 15), imageField: "start_image_url", lengthAs: "text" },
	},
	"kling-v3-pro": {
		provider: "fal",
		job: "clip",
		endpoint: "fal-ai/kling-video/v3/pro/image-to-video",
		billedBy: "second",
		usdPerUnit: 0.112,
		roundUp: true,
		priceChecked: "2026-12-05",
		options: { generate_audio: false },
		clip: { lengths: everySecond(3, 15), imageField: "start_image_url", lengthAs: "text" },
	},
	"minimax-h3": {
		provider: "fal",
		job: "clip",
		endpoint: "minimax/h3/image-to-video",
		billedBy: "second",
		usdPerUnit: 0.06,
		roundUp: true,
		priceChecked: "2026-12-05",
		options: { resolution: "768P" },
		clip: { lengths: everySecond(5, 15), imageField: "image_url", lengthAs: "number" },
	},
	"veo-3.1-fast": {
		provider: "fal",
		job: "clip",
		endpoint: "fal-ai/veo3.1/fast/image-to-video",
		billedBy: "second",
		usdPerUnit: 0.1,
		roundUp: true,
		priceChecked: "2026-12-05",
		options: { generate_audio: false, aspect_ratio: "9:16", resolution: "1080p" },
		clip: { lengths: [4, 6, 8], imageField: "image_url", lengthAs: "seconds" },
	},
	"wan-3": {
		provider: "fal",
		job: "clip",
		endpoint: "alibaba/wan-3.0/image-to-video",
		billedBy: "second",
		usdPerUnit: 0.2,
		roundUp: true,
		priceChecked: "2026-12-05",
		options: { audio: false, aspect_ratio: "9:16", resolution: "1080p" },
		clip: { lengths: everySecond(2, 30), imageField: "start_image_url", lengthAs: "number" },
	},
} satisfies Record<string, Model>;

/** A length as the model writes it: 5, "5" or "5s". */
const durationOf = (shape: ClipRequestShape, length: number): number | string => {
	switch (shape.lengthAs) {
		case "number":
			return length;
		case "text":
			return String(length);
		case "seconds":
			return `${length}s`;
	}
};

/** The still, inline. FAL has no documented upload call; `ClipTools.still` keeps it small. */
const dataUri = (file: string) =>
	Effect.tryPromise({
		try: () => readFile(file),
		catch: (error) =>
			fail(
				"failed",
				`Couldn't read the still ${file}: ${error instanceof Error ? error.message : String(error)}`,
				"Run it again; nothing was sent.",
			),
	}).pipe(Effect.map(jpegDataUri));

const Result = Schema.Struct({ video: Schema.Struct({ url: Schema.String }) });

/** How long a run waits for one clip, queued or running: video models take minutes each. */
const CLIP_WAIT: WaitLimit = "30 minutes";

export const falVideoLayer = Layer.effect(
	ClipMaker,
	Effect.gen(function* () {
		const queue = yield* falQueue;

		const submit = Effect.fn("falVideo.submit")(function* (model: Model, ask: ClipAsk) {
			if (model.clip === undefined) {
				return yield* fail(
					"usage",
					`${model.endpoint} isn't a clip model: it has no clip settings.`,
					"Choose a clip model (models list).",
				);
			}
			return yield* queue.submit(model.endpoint, {
				// A model added in config.json can add fields…
				...model.options,
				// …but not change these: the reservation was made for this length, of this still.
				prompt: ask.prompt,
				[model.clip.imageField]: yield* dataUri(ask.image),
				duration: durationOf(model.clip, ask.seconds),
			});
		});

		const result = Effect.fn("falVideo.result")(function* (request: QueuedRequest) {
			const answer = yield* queue.result(request, Result, CLIP_WAIT);
			if (answer.video.url === "") {
				return yield* withoutMedia(`FAL request ${request.requestId} returned no video`);
			}
			return { url: answer.video.url } satisfies ClipMedia;
		});

		return ClipMaker.of({
			provider: FAL.id,
			keys: [FAL_KEY],
			checks: Effect.succeed(addressChecks(queue.env, FAL.id)),
			models: FAL_VIDEO_MODELS,
			defaultModel: "kling-v3-standard",
			submit,
			result,
			download: (media: ClipMedia, output: string) => queue.downloadTo(media.url, output),
		});
	}),
);
