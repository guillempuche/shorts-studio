// A post's freshness, put together from each context's share: audio checks the transcript, story
// the beats, images the beats' images, render the clips, the draft and the carousel. The manifest
// declares the record and the service (packages/manifest/src/application/freshness.ts); this is the one place that knows
// every context, as the composition of the app.

import { type Freshness, FreshnessChecks } from "@shorts-studio/manifest";
import { Effect, Layer } from "effect";
import { transcriptOf } from "./audio/freshness.ts";
import { imagesFreshness } from "./images/freshness.ts";
import { renderFreshness } from "./render/freshness.ts";
import { beatsOf } from "./story/freshness.ts";

/** What the parts read: the history and the renderers, captured once when the layer is built. */
type PartServices =
	| Effect.Services<ReturnType<typeof imagesFreshness>>
	| Effect.Services<ReturnType<typeof renderFreshness>>;

/**
 * The FreshnessChecks service. Spreading each share into a `Freshness` makes a field nobody fills
 * a type error, rather than a post that reads as up to date.
 */
export const freshnessChecksLayer = Layer.effect(
	FreshnessChecks,
	Effect.gen(function* () {
		const services = yield* Effect.context<PartServices>();
		return FreshnessChecks.of({
			of: (ctx, post) =>
				Effect.all({ images: imagesFreshness(ctx, post), render: renderFreshness(ctx, post) }).pipe(
					Effect.map(
						({ images, render }): Freshness => ({
							transcript: transcriptOf(post),
							...beatsOf(post),
							...images,
							...render,
						}),
					),
					Effect.provideContext(services),
				),
		});
	}),
);
