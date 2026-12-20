// Render's share of a post's status: its carousel's steps and its clips' problems, worked out from
// the post's freshness.

import type { Post } from "@shorts-studio/domain/post";
import { carouselInProgress, carouselStepsOf, isCarouselOnly } from "../carousel-steps.ts";
import { clipProblems } from "../clip-problems.ts";
import type { Freshness } from "../manifest/freshness.ts";
import type { RenderStatus } from "../manifest/post-status.ts";
import { keepsReviewedDraft } from "./freshness.ts";

export const renderStatus = (post: Post, fresh: Freshness): RenderStatus => ({
	carouselSteps: carouselStepsOf(post, fresh.carousel),
	carouselOnly: isCarouselOnly(post),
	carouselInProgress: carouselInProgress(post, fresh.carousel),
	clipProblems: clipProblems(post.slug, post.beats?.items ?? [], fresh.clips),
	keepsReviewedDraft: keepsReviewedDraft(post),
});
