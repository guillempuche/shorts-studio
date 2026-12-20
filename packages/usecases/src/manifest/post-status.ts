// A post's status as its next steps read it: its freshness, plus what render works out from it.
// Render contributes its share (render/status.ts) and the app puts them together (post-status.ts),
// as with freshness, so posts' next steps never import render.

import type { ShortsError } from "@shorts-studio/domain/errors";
import type { NextStep } from "@shorts-studio/domain/next-step";
import type { Post } from "@shorts-studio/domain/post";
import { type Effect, Context as Services } from "effect";
import type { Context } from "../context.ts";
import type { Freshness } from "./freshness.ts";

/** Render's share of a post's status. */
export interface RenderStatus {
	/** Each platform's carousel steps, which come after the video's. */
	readonly carouselSteps: ReadonlyArray<NextStep>;
	/** A post that's only a carousel gets only its carousel's steps. */
	readonly carouselOnly: boolean;
	/** While a carousel is in progress, the post isn't offered for archiving. */
	readonly carouselInProgress: boolean;
	/** What's wrong with the beats' clips, each with its fix. */
	readonly clipProblems: ReadonlyArray<{ readonly what: string; readonly fix: string }>;
	/** Whether a new look alone leaves the reviewed draft as it is. */
	readonly keepsReviewedDraft: boolean;
}

export type PostStatus = Freshness & RenderStatus;

export class PostStatusChecks extends Services.Service<
	PostStatusChecks,
	{ readonly of: (ctx: Context, post: Post) => Effect.Effect<PostStatus, ShortsError> }
>()("shorts-studio/PostStatusChecks") {}

/** The post's status, from every context's share. */
export const postStatusOf = (ctx: Context, post: Post) =>
	PostStatusChecks.use((checks) => checks.of(ctx, post));
