// Render's share of a post's status: its carousel's steps and its clips' problems, worked out from
// the post's freshness.

import type { Freshness, Post, RenderStatus } from "@shorts-studio/manifest";
import { isCarouselOnly } from "@shorts-studio/manifest";
import { carouselInProgress, carouselStepsOf } from "../carousel-steps.ts";
import { clipProblems } from "../clip-problems.ts";
import { keepsReviewedDraft } from "./freshness.ts";

export const renderStatus = (post: Post, fresh: Freshness): RenderStatus => ({
	carouselSteps: carouselStepsOf(post, fresh.carousel),
	carouselOnly: isCarouselOnly(post),
	carouselInProgress: carouselInProgress(post, fresh.carousel),
	clipProblems: clipProblems(post.slug, post.beats?.items ?? [], fresh.clips),
	keepsReviewedDraft: keepsReviewedDraft(post),
});
