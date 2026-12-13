// Saving the notes the user takes on the review page. Each is written under the post's lock and
// waits in `post.json` for the user's review. A note is taken on what the page showed, so it's
// refused when that draft or render is no longer the post's: the page loads the new one instead.

import { randomUUID } from "node:crypto";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import { type Post, withWaitingNotes } from "@shorts-studio/domain/post";
import {
	type DraftBeat,
	type DraftNote,
	draftBeatAt,
	draftBeatsOf,
	noteFrame,
	type SlideWaitingNote,
} from "@shorts-studio/domain/review-notes";
import { Effect } from "effect";
import { carouselOf } from "../carousel-checks.ts";
import type { Context } from "../context.ts";
import { NO_HINTS } from "../draft-hints.ts";
import { refuseArchived, updatePost } from "../post-store.ts";
import { ownInputsMatch } from "../render/freshness.ts";

/**
 * The beats the post's draft showed. A draft rendered before drafts recorded them showed today's
 * beats only while it's still up to date; otherwise they're unknown.
 */
export const draftBeatsShown = (ctx: Context, post: Post): ReadonlyArray<DraftBeat> | undefined => {
	const draft = post.draft;
	if (draft === undefined) return undefined;
	if (draft.beats !== undefined) return draft.beats;
	// A draft that doesn't record its beats predates draft hints, so it was rendered without any.
	return ownInputsMatch(ctx, post, draft.rendererVersion, NO_HINTS)
		? draftBeatsOf(post.beats?.items ?? [])
		: undefined;
};

/** The beat on `frame` of the post's draft, when the draft's beats are known. */
const draftBeatOnFrame = (ctx: Context, post: Post, frame: number): number | undefined => {
	const beats = draftBeatsShown(ctx, post);
	return beats === undefined ? undefined : draftBeatAt(beats, frame)?.beat;
};

/** A draft note at `frame` of the post's current draft, ready to wait for the review. */
export const draftNoteAt = (
	ctx: Context,
	post: Post & { readonly draft: NonNullable<Post["draft"]> },
	frame: number,
	text: string,
	id: string = randomUUID(),
): DraftNote => {
	const beat = draftBeatOnFrame(ctx, post, frame);
	return {
		id,
		at: ctx.now().toISOString(),
		frame,
		...(beat === undefined ? {} : { beat }),
		draftHash: post.draft.hash,
		text: text.trim(),
	};
};

/** The post's draft, while it's still the one the page showed (`draftHash`). */
const draftShown = (
	post: Post,
	draftHash: string,
): Effect.Effect<NonNullable<Post["draft"]>, ShortsError> => {
	if (post.draft === undefined) {
		return Effect.fail(
			fail(
				"not-found",
				`${post.slug} has no draft to take notes on.`,
				"Wait for the agent to render it.",
			),
		);
	}
	return post.draft.hash === draftHash
		? Effect.succeed(post.draft)
		: Effect.fail(
				fail(
					"stale",
					`${post.slug}'s draft was rendered again, so the note wasn't saved.`,
					"The page loads the new draft; take the note again on it.",
				),
			);
};

/** Saves a note at `seconds` into the draft the page showed (`draftHash`). */
export const addDraftNote = (
	ctx: Context,
	slug: string,
	input: { readonly seconds: number; readonly text: string; readonly draftHash: string },
): Effect.Effect<DraftNote, ShortsError> =>
	Effect.gen(function* () {
		const id = randomUUID();
		const post = yield* updatePost(ctx, slug, "review page", (current) =>
			Effect.gen(function* () {
				yield* refuseArchived(current, "a review note");
				const draft = yield* draftShown(current, input.draftHash);
				const frame = noteFrame(input.seconds, draft.durationSec);
				return withWaitingNotes(current, "draft", [
					...(current.waitingNotes?.draft ?? []),
					draftNoteAt(ctx, { ...current, draft }, frame, input.text, id),
				]);
			}),
		);
		// Found by id: the post holds every note waiting, this one among them.
		return post.waitingNotes?.draft?.find((note) => note.id === id) as DraftNote;
	});

/** Why the page's slides can't take a note any more, checked under the lock. */
const refuseOtherRender = (
	post: Post,
	platform: CarouselPlatform,
	slide: number,
	render: string,
): Effect.Effect<void, ShortsError> =>
	Effect.gen(function* () {
		const current = (yield* carouselOf(post))[platform]?.render;
		if (current?.id !== render) {
			return yield* fail(
				"stale",
				`${post.slug}'s ${platform} slides were rendered again, so the note wasn't saved.`,
				"The page loads the new slides; take the note again on them.",
			);
		}
		if (slide > current.slides.length) {
			return yield* fail(
				"usage",
				`No slide ${slide}: ${post.slug}'s ${platform} render has ${current.slides.length}, numbered from 1.`,
				"Take the note on a slide the page shows.",
			);
		}
	});

/** Saves a note on one platform's slide, from the render the page showed. */
export const addSlideNote = (
	ctx: Context,
	slug: string,
	input: {
		readonly platform: CarouselPlatform;
		readonly slide: number;
		readonly render: string;
		readonly text: string;
	},
): Effect.Effect<SlideWaitingNote, ShortsError> =>
	Effect.gen(function* () {
		const id = randomUUID();
		const post = yield* updatePost(ctx, slug, "review page", (current) =>
			Effect.gen(function* () {
				yield* refuseArchived(current, "a review note");
				yield* refuseOtherRender(current, input.platform, input.slide, input.render);
				const note: SlideWaitingNote = {
					id,
					at: ctx.now().toISOString(),
					...input,
					// The slide's title as the page showed it, read under the lock with its render.
					title: current.carousel?.slides[input.slide - 1]?.title ?? "",
					text: input.text.trim(),
				};
				return withWaitingNotes(current, "slides", [...(current.waitingNotes?.slides ?? []), note]);
			}),
		);
		// Found by id: the post holds every note waiting, this one among them.
		return post.waitingNotes?.slides?.find((note) => note.id === id) as SlideWaitingNote;
	});
