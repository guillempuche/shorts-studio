// Next steps for a post whose freshness a test chooses, with render's share worked out from it as
// the app does.

import type { Post } from "@shorts-studio/domain/post";
import { type Freshness, UP_TO_DATE } from "../manifest/freshness.ts";
import { nextStepsOf } from "../operations/post.ts";
import { statusOf } from "../post-status.ts";

export const stepsOf = (post: Post, fresh: Freshness = UP_TO_DATE) =>
	nextStepsOf(post, statusOf(post, fresh));
