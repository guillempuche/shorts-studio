// Paid image requests not fetched yet. Posts (archive) and story (a new beat plan) refuse while a
// beat has one and say how to fetch it; fetching is images' work, so images implements this service
// (packages/usecases/src/operations/image-requests.ts) and the app provides it.

import { Context } from "effect";
import type { Beat, Post } from "../domain/post.ts";
import type { Context as RunContext } from "./context.ts";

/** The command that fetches the saved requests, and what running it does. */
export interface SavedFix {
	readonly cli: string;
	readonly what: string;
}

export class SavedRequests extends Context.Service<
	SavedRequests,
	{
		/** How to fetch `beats`' saved requests, for a refusal's fix. */
		fetchFix(ctx: RunContext, post: Post, beats: ReadonlyArray<Beat>): SavedFix;
	}
>()("shorts-studio/SavedRequests") {}
