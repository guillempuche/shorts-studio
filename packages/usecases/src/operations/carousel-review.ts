// `carousel review`: the user's decision on one platform's slides, like `post review` on a draft.
// It runs only in their own terminal, and only on the render they looked at: `--render` names it,
// so slides the agent drew again meanwhile are never approved unseen.

import { join } from "node:path";
import { CarouselStatus, carouselStatusOf } from "@shorts-studio/domain/carousel";
import { Decision } from "@shorts-studio/domain/decision";
import {
	CarouselPlatform,
	type CarouselRender,
	type SlideNote,
} from "@shorts-studio/domain/manifest/carousel";
import { type Post, withWaitingNotes } from "@shorts-studio/domain/post";
import type { SlideWaitingNote } from "@shorts-studio/domain/review-notes";
import { fail, fileHash, parseNumberedNotes, type ShortsError } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { carouselInputHash, carouselOf } from "../carousel-checks.ts";
import type { Context } from "../context.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { confirmByUser, requireUser } from "../manifest/user-decisions.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost, refuseArchived, updatePost } from "../post-store.ts";
import { notesSignedFor, viaOf } from "../review-page/decider.ts";
import { NextFields, nextOf } from "./post.ts";

/** The command the user runs, as the refusals name it. */
const reviewCommand = (input: {
	readonly post: string;
	readonly platform: CarouselPlatform;
	readonly render: string;
	readonly decision: Decision;
}) =>
	`carousel review --post ${input.post} --platform ${input.platform} --render ${input.render} --decision ${input.decision}`;

/** The platform's render the user looked at, or why there's none to review. */
const renderToReview = (
	post: Post,
	platform: CarouselPlatform,
	seen: string,
): Effect.Effect<CarouselRender, ShortsError> =>
	Effect.gen(function* () {
		const carousel = yield* carouselOf(post);
		const render = carousel[platform]?.render;
		if (render === undefined) {
			return yield* fail(
				"not-found",
				`${post.slug}'s ${platform} slides haven't been rendered yet, so there's nothing to review.`,
				`Render them first: carousel render --post ${post.slug} --platform ${platform}`,
			);
		}
		if (render.id !== seen) {
			return yield* fail(
				"stale",
				`${post.slug}'s ${platform} slides were rendered again (render ${render.id}) since render ${seen}, so nothing was recorded.`,
				`Look at carousel/${platform}/ again, then review render ${render.id}.`,
			);
		}
		if (render.inputHash !== carouselInputHash(carousel.slides, render)) {
			return yield* fail(
				"stale",
				`${post.slug}'s slides changed since render ${render.id}, so its pictures aren't the carousel any more; nothing was recorded.`,
				`Ask the agent to render them again (carousel render --post ${post.slug} --platform ${platform}), then review the new render.`,
			);
		}
		return render;
	});

/** Fails unless every picture on disk is the one the render recorded: what the user saw. */
const refuseChangedFiles = (ctx: Context, post: Post, render: CarouselRender) =>
	Effect.gen(function* () {
		for (const slide of render.slides) {
			const hash = yield* fileHash(join(postDir(ctx, post.slug), slide.file)).pipe(
				Effect.orElseSucceed(() => "gone"),
			);
			if (hash !== slide.hash) {
				return yield* fail(
					"stale",
					`${slide.file} isn't the picture render ${render.id} drew, so nothing was recorded.`,
					`Render the slides again (carousel render --post ${post.slug} --platform …), look at them, then review the new render.`,
				);
			}
		}
	});

/** Each note on a slide that exists, with the slide's title, so it reads right after a reorder. */
const slideNotesOf = (
	post: Post,
	notes: ReadonlyArray<{ readonly number: number; readonly note: string }>,
): Effect.Effect<ReadonlyArray<SlideNote>, ShortsError> => {
	const slides = post.carousel?.slides ?? [];
	const unknown = notes.filter(({ number }) => number < 1 || number > slides.length);
	if (unknown.length > 0) {
		return Effect.fail(
			fail(
				"usage",
				`No slide ${unknown.map((n) => n.number).join(", ")}: ${post.slug}'s carousel has ${slides.length}, numbered from 1.`,
				`See them in carousel/<platform>/slides.md, or with post show --post ${post.slug}.`,
			),
		);
	}
	return Effect.succeed(
		notes.map(({ number, note }) => ({
			slide: number,
			title: slides[number - 1]?.title ?? "",
			note,
		})),
	);
};

/** Fails when `carousel review` would refuse this review of `post` as it is now. */
export const checkCarouselReview = (
	ctx: Context,
	post: Post,
	review: {
		readonly platform: CarouselPlatform;
		readonly render: string;
		/** The slides the review has a note on, numbered from 1. */
		readonly slides: ReadonlyArray<number>;
	},
) =>
	Effect.gen(function* () {
		const render = yield* renderToReview(post, review.platform, review.render);
		yield* refuseChangedFiles(ctx, post, render);
		yield* slideNotesOf(
			post,
			review.slides.map((number) => ({ number, note: "" })),
		);
	});

/** The page's notes waiting on `platform`'s slides. */
const waitingOn = (post: Post, platform: CarouselPlatform): ReadonlyArray<SlideWaitingNote> =>
	(post.waitingNotes?.slides ?? []).filter((note) => note.platform === platform);

/** What `carousel review` prints before recording: every page note on the platform it takes in. */
const slideNoteLines = (
	notes: ReadonlyArray<SlideWaitingNote>,
	platform: CarouselPlatform,
): ReadonlyArray<string> =>
	notes.length === 0
		? []
		: [
				`Taking in ${notes.length} ${notes.length === 1 ? "note" : "notes"} on the ${platform} slides from the review page:`,
				...notes.map(
					(note) => `  slide ${note.slide} ("${note.title}", render ${note.render}): ${note.text}`,
				),
			];

/**
 * The page's notes as the review keeps them, each with the title its slide had then. One taken
 * on another render than the reviewed one keeps that render, so it isn't read as being about
 * these slides.
 */
const pageNotesOf = (
	notes: ReadonlyArray<SlideWaitingNote>,
	reviewed: string,
): ReadonlyArray<SlideNote> =>
	notes.map((note) => ({
		slide: note.slide,
		title: note.title,
		note: note.text,
		...(note.render === reviewed ? {} : { render: note.render }),
	}));

export const carouselReview = defineOperation({
	name: "carousel_review",
	description:
		"Record the user's decision on one platform's carousel: approve, fix (with notes per slide) or reject, for the render they looked at. CLI only: the decision is the user's.",
	params: {
		post: p.string("Post slug"),
		platform: p.literals(CarouselPlatform.literals, "instagram or tiktok"),
		render: p.string("The render you looked at, as post show names it"),
		decision: p.literals(Decision.literals, "approve, fix or reject"),
		note: p.optional(p.string("What to change, or why")),
		slideNotes: p.optional(
			p.string('Notes per slide, numbered from 1: "3:too long;5:wrong photo"'),
		),
	},
	output: Schema.Struct({
		platform: CarouselPlatform,
		status: CarouselStatus,
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-only",
	spends: false,
	perPost: ["render", "note", "slideNotes"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("carousel_review")(function* (input, ctx) {
		yield* requireUser(ctx, reviewCommand(input), undefined, { ask: false });
		const notes = yield* parseNumberedNotes(
			input.slideNotes,
			"slide",
			'"3:too long;5:wrong photo"',
		);
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "carousel review");
		// Every page note the review takes in is listed before anything is recorded.
		const shown = notesSignedFor(ctx, waitingOn(before, input.platform));
		const noteLines = slideNoteLines(shown, input.platform);
		for (const line of noteLines) ctx.log(line);
		const shownIds = new Set(shown.map((note) => note.id));
		yield* refuseChangedFiles(
			ctx,
			before,
			yield* renderToReview(before, input.platform, input.render),
		);
		// Asked once the input is checked and the notes listed: they're what the user confirms.
		yield* confirmByUser(ctx, reviewCommand(input), undefined, shown.length === 0 ? [] : noteLines);
		const post = yield* updatePost(ctx, input.post, "carousel review", (current) =>
			Effect.gen(function* () {
				yield* refuseArchived(current, "carousel review");
				// Checked again under the lock: a render may have finished since the first read.
				yield* renderToReview(current, input.platform, input.render);
				const taken = waitingOn(current, input.platform).filter((note) => shownIds.has(note.id));
				const slideNotes = [
					...(yield* slideNotesOf(current, notes)),
					...pageNotesOf(taken, input.render),
				];
				const carousel = yield* carouselOf(current);
				const review = {
					decision: input.decision,
					at: ctx.now().toISOString(),
					render: input.render,
					...(input.note === undefined ? {} : { note: input.note }),
					...(slideNotes.length === 0 ? {} : { slideNotes }),
					...viaOf(ctx),
				};
				const stillWaiting = (current.waitingNotes?.slides ?? []).filter(
					(note) => !shownIds.has(note.id),
				);
				return {
					...withWaitingNotes(current, "slides", stillWaiting),
					carousel: { ...carousel, [input.platform]: { ...carousel[input.platform], review } },
				};
			}),
		);
		const carousel = yield* carouselOf(post);
		return {
			platform: input.platform,
			// The render matches the slides: `renderToReview` checked it under the lock.
			status: carouselStatusOf(carousel, input.platform, true),
			...(yield* syncOutbox(ctx, post.slug, "carousel review")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Review recorded: the ${o.platform} carousel is ${o.status}.`,
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
