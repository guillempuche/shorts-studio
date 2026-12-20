// A post's status, put together from its freshness and render's share of it. The manifest declares
// the record and the service (manifest/post-status.ts); this is the app's composition.

import type { Post } from "@shorts-studio/domain/post";
import { Effect, Layer } from "effect";
import { type Freshness, FreshnessChecks } from "./manifest/freshness.ts";
import { type PostStatus, PostStatusChecks } from "./manifest/post-status.ts";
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
