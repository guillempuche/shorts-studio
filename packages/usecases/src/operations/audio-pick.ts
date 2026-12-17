// `attempt pick` for a voice-over or music: an earlier one goes back as the post's audio, or its
// bed. That's new audio, so it's transcribed again and, unless it was made from the approved
// script, approved again, like any change to the audio.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AttemptLine } from "@shorts-studio/domain/attempts";
import { fail } from "@shorts-studio/domain/errors";
import type { Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";

import type { Context } from "../context.ts";
import { AttemptHistory } from "../manifest/ports.ts";
import { MediaTools } from "../ports.ts";
import { postDir, readPost, refuseArchived, updatePost, withImagesLock } from "../post-store.ts";
import { viaOf } from "../review-page/decider.ts";

/** Where an attempt goes back to: the post's audio, or the bed under its voice. */
export const slotOf = (attempt: AttemptLine): "audio" | "bed" =>
	attempt.job === "music" && attempt.track === "bed" ? "bed" : "audio";

/** `post` with `attempt`'s file back as its audio or bed. */
const withAudioFrom = (post: Post, attempt: AttemptLine, durationSec: number): Post => {
	const made = {
		file: attempt.file,
		hash: attempt.hash,
		origin: "ai" as const,
		durationSec,
		source: attempt.job === "voice" ? "audio voice" : "audio music",
		attempt: attempt.id,
		...(attempt.script === undefined ? {} : { fromScript: attempt.script }),
	};
	if (slotOf(attempt) === "bed") return { ...post, music: made };
	return {
		...post,
		audio: { ...made, kind: attempt.job === "voice" ? ("speech" as const) : ("music" as const) },
	};
};

/** Puts voice-over or music `attempt` back on the post and records that the user kept it. */
export const pickAudio = (ctx: Context, slug: string, attempt: AttemptLine) =>
	withImagesLock(
		ctx,
		slug,
		"attempt pick",
		Effect.gen(function* () {
			yield* refuseArchived(yield* readPost(ctx, slug), "attempt pick");
			const file = join(postDir(ctx, slug), attempt.file);
			if (!existsSync(file)) {
				return yield* fail(
					"not-found",
					`Attempt ${attempt.id}'s file ${attempt.file} is gone, so nothing was picked.`,
					`Make it again with ${attempt.job === "voice" ? "audio voice" : "audio music"} --post ${slug} --dry-run, or pick another (post history --post ${slug}).`,
				);
			}
			const durationSec = yield* (yield* MediaTools).duration(file);
			return yield* updatePost(ctx, slug, "attempt pick", (current) =>
				AttemptHistory.use((history) =>
					history
						.append(postDir(ctx, slug), [
							{
								type: "verdict",
								at: ctx.now().toISOString(),
								attempt: attempt.id,
								verdict: "kept",
								...viaOf(ctx),
							},
						])
						.pipe(Effect.as(withAudioFrom(current, attempt, durationSec))),
				),
			);
		}),
	);
