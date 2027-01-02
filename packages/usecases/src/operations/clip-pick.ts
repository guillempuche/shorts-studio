// `attempt pick` for an AI clip: an earlier clip of a beat put back on it. Its video is converted
// again like any clip (or its working copy reused), under the post's render lock and a render
// slot, and the user's choice is recorded as a `kept` verdict in the same write.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { agentStep, fail, type ShortsError } from "@shorts-studio/kernel";
import type { AttemptLine, Context, RunMode } from "@shorts-studio/manifest";
import {
	AttemptHistory,
	type Beat,
	CENTRE,
	clipRequestHeld,
	isMadeFrom,
	mapBeats,
	type Post,
	postDir,
	readPost,
	refuseArchived,
	updatePost,
	viaOf,
	withRender,
} from "@shorts-studio/manifest";
import { Effect } from "effect";
import { aiBeatClip, clipLengthAgainst, convertAiVideo } from "./clip-animate.ts";

/**
 * Fails unless `attempt`, an AI clip, can go back on its beat in `post` now: the beat is still
 * there, waits for no other clip, shows no video of the user's, still shows the image the clip was
 * made from, and the clip's video is still there.
 */
/** A clip that can go back on its beat, with the image, motion and length its line records. */
interface PickableClip {
	readonly beat: Beat;
	readonly image: string;
	readonly seconds: number;
	readonly prompt: string;
}

const checkClipPickable = (
	ctx: Context,
	post: Post,
	attempt: AttemptLine,
): Effect.Effect<PickableClip, ShortsError> => {
	const slug = post.slug;
	const beat = post.beats?.items.find((b) => b.index === attempt.beat);
	if (beat === undefined) {
		return Effect.fail(
			fail(
				"conflict",
				`Clip ${attempt.id} was made for beat ${attempt.beat}, which ${slug} no longer has: its beats were planned again since.`,
				`Pick an attempt made for the beats as they are now: post history --post ${slug}`,
			),
		);
	}
	if (beat.clipRequest !== undefined) {
		return Effect.fail(clipRequestHeld(slug, beat, "attempt pick"));
	}
	if (beat.clip !== undefined && beat.clip.ai === undefined) {
		return Effect.fail(
			fail(
				"conflict",
				`Beat ${beat.index} shows a video of its own (${beat.clip.source}), so nothing was picked.`,
				`Take it off first with clip remove --post ${slug} --beat ${beat.index}, then pick again.`,
			),
		);
	}
	if (
		attempt.image === undefined ||
		attempt.seconds === undefined ||
		attempt.prompt === undefined
	) {
		return Effect.fail(
			fail(
				"conflict",
				`Clip ${attempt.id}'s line in history.jsonl doesn't say which image, motion or length it was made from, so nothing was picked.`,
				`Animate the beat again instead: clip animate --post ${slug} --beat ${beat.index} --dry-run`,
			),
		);
	}
	const { image } = beat;
	if (image === undefined || !isMadeFrom(image, attempt.image)) {
		// The same picture, cropped elsewhere: say where, since nothing else shows it.
		const clipFocus = attempt.focus ?? CENTRE;
		if (
			image !== undefined &&
			image.focus !== undefined &&
			isMadeFrom({ hash: image.hash, focus: clipFocus }, attempt.image)
		) {
			const back = agentStep("image_crop", {
				post: slug,
				beat: beat.index,
				focus: `${clipFocus.x},${clipFocus.y}`,
			});
			return Effect.fail(
				fail(
					"conflict",
					`Clip ${attempt.id} was made from another part of beat ${beat.index}'s picture than the one that shows now, so nothing was picked.`,
					`Move the crop back first: ${back.cli}. Then pick this clip.`,
					[back],
				),
			);
		}
		return Effect.fail(
			fail(
				"conflict",
				`Clip ${attempt.id} was made from an image beat ${beat.index} no longer shows, so nothing was picked.`,
				`Pick that image back first if it's in the history (post history --post ${slug} --beat ${beat.index}), then this clip.`,
			),
		);
	}
	if (!existsSync(join(postDir(ctx, slug), attempt.file))) {
		return Effect.fail(
			fail(
				"not-found",
				`Clip ${attempt.id}'s video ${attempt.file} is gone, so nothing was picked.`,
				`Make another with clip animate --post ${slug} --beat ${beat.index} --dry-run, or pick another (post history --post ${slug}).`,
			),
		);
	}
	return Effect.succeed({
		beat,
		image: attempt.image,
		seconds: attempt.seconds,
		prompt: attempt.prompt,
	});
};

/** Puts AI clip `attempt` back on its beat and records that the user kept it. */
export const pickClip = (ctx: Context, slug: string, attempt: AttemptLine, mode: RunMode) =>
	withRender(ctx, slug, "attempt pick", mode, (inSlot) =>
		Effect.gen(function* () {
			const post = yield* readPost(ctx, slug);
			yield* refuseArchived(post, "attempt pick");
			const { beat, image, seconds, prompt } = yield* checkClipPickable(ctx, post, attempt);
			const { copy, fit } = yield* convertAiVideo(ctx, slug, beat, attempt.file, inSlot);
			if (fit === "too-short") {
				return yield* fail(
					"conflict",
					`Clip ${attempt.id} is ${clipLengthAgainst(copy.frames, beat)}: the beat grew since it was made, so nothing was picked.`,
					`Animate the beat again for its new length: clip animate --post ${slug} --beat ${beat.index} --dry-run`,
				);
			}
			const clip = aiBeatClip(attempt.file, copy, fit === "hold", {
				provider: attempt.provider,
				model: attempt.model,
				prompt,
				image,
				attempt: attempt.id,
				askedSec: seconds,
				inputHash: attempt.inputHash,
			});
			return yield* updatePost(ctx, slug, "attempt pick", (current) =>
				Effect.gen(function* () {
					// Checked again under post.json's lock: the beats may have changed while converting.
					const now = (yield* checkClipPickable(ctx, current, attempt)).beat;
					if (now.start !== beat.start || now.end !== beat.end) {
						return yield* fail(
							"conflict",
							`${slug}'s beats were cut again while the clip was converting, so nothing was picked.`,
							`See the beats with post show --post ${slug}, then pick again.`,
						);
					}
					yield* AttemptHistory.use((history) =>
						history.append(postDir(ctx, slug), [
							{
								type: "verdict",
								at: ctx.now().toISOString(),
								attempt: attempt.id,
								verdict: "kept",
								...viaOf(ctx),
							},
						]),
					);
					return mapBeats(current, (b) => (b.index === beat.index ? { ...b, clip } : b));
				}),
			);
		}),
	);
