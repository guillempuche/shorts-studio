// Lines a post's history gets when the user picks or rejects an attempt, and the beat that then
// shows the picked one.

import type { AttemptLine, VerdictLine } from "@shorts-studio/domain/attempts";
import { mapBeats, type Post } from "@shorts-studio/domain/post";
import type { Context } from "../context.ts";
import { viaOf } from "../review-page/decider.ts";

export const verdictLine = (
	ctx: Context,
	attempt: AttemptLine,
	verdict: VerdictLine["verdict"],
	reason?: string,
): VerdictLine => ({
	type: "verdict",
	at: ctx.now().toISOString(),
	attempt: attempt.id,
	verdict,
	...(reason === undefined ? {} : { reason }),
	...viaOf(ctx),
});

/** `post` with the image of attempt `id` marked as the user's choice. */
export const markPicked = (post: Post, id: string): Post =>
	mapBeats(post, (beat) =>
		beat.image?.attempt === id
			? { ...beat, image: { ...beat.image, picked: true as const } }
			: beat,
	);
