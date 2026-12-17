// The ports the images context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { ShortsError } from "@shorts-studio/domain/errors";
import type { Model } from "@shorts-studio/domain/models";
import { Context, type Effect } from "effect";
import type { ProviderInfo, QueuedRequest } from "../ports.ts";
import type { OwnModels } from "../spending/ports.ts";

export type ImageRequest = QueuedRequest;

/**
 * Where a finished image is, and whether the provider's safety checker flagged it. It's saved with
 * the request before the download: the provider keeps a result for less time than its media.
 */
export interface ImageMedia {
	readonly url: string;
	/** False when the provider reports no flag. */
	readonly flagged: boolean;
}

/** What an image model is asked for: the full prompt, the seed, and any reference pictures. */
export interface ImageAsk {
	readonly prompt: string;
	/** What the image must not show, for a model whose models-list entry names its field. */
	readonly negativePrompt?: string | undefined;
	readonly seed: number;
	/**
	 * Reference pictures as JPEG bytes, already read and checked against what the user approved, so
	 * nothing is read from disk once the request is paid for.
	 */
	readonly pictures: ReadonlyArray<Uint8Array>;
}

export class ImageMaker extends Context.Service<
	ImageMaker,
	ProviderInfo &
		OwnModels & {
			/**
			 * Sends one image request. With pictures, it goes to the model's reference endpoint;
			 * pictures for a model that takes none fail with reason `NotSent`, sending nothing.
			 */
			submit(model: Model, ask: ImageAsk): Effect.Effect<ImageRequest, ShortsError>;
			/**
			 * Waits for the request, then says where its image is. Fails with reason `RequestEnded`
			 * when the provider gave up on it without billing it, and `RequestGone` when it's over
			 * and may have been billed: its result expired, or the model rejected the input.
			 */
			result(request: ImageRequest): Effect.Effect<ImageMedia, ShortsError>;
			/** The image's bytes. Fails with reason `RequestGone` once the provider no longer has it. */
			download(media: ImageMedia): Effect.Effect<Uint8Array, ShortsError>;
		}
>()("shorts-studio/ImageMaker") {}
