// A post's status, put together from its freshness and render's share of it. The manifest declares
// the record and the service (packages/manifest/src/application/post-status.ts); this is the app's composition.

import type { Post } from "@shorts-studio/manifest";
import {
	type Freshness,
	FreshnessChecks,
	type PostStatus,
	PostStatusChecks,
} from "@shorts-studio/manifest";
import { Effect, Layer } from "effect";
import { renderStatus } from "./render/status.ts";

/** The status of a post whose freshness is known. */
export const statusOf = (post: Post, fresh: Freshness): PostStatus => ({
	...fresh,
	...renderStatus(post, fresh),
});

/** The PostStatusChecks service, built on FreshnessChecks. */
export const postStatusLayer = Layer.effect(
	PostStatusChecks,
	Effect.gen(function* () {
		const freshness = yield* FreshnessChecks;
		return PostStatusChecks.of({
			of: (ctx, post) => Effect.map(freshness.of(ctx, post), (fresh) => statusOf(post, fresh)),
		});
	}),
);
