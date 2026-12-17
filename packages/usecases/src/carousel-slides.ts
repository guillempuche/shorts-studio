// Writing a carousel's slides: what the agent gives for each one, checked as a whole before
// anything is saved, then each slide's picture made. `carousel set` and `slide set` both end
// here, so a carousel never holds slides that break its rules, whichever command wrote them.

import {
	carouselProblems,
	type PhotoOfLayout,
	type SlideDraft,
	slideName,
} from "@shorts-studio/domain/carousel";
import { type ErrorCode, fail, type ShortsError } from "@shorts-studio/domain/errors";
import { Focus } from "@shorts-studio/domain/manifest/beat-media";
import { type Slide, type SlidePhoto, SlideRole } from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";
import type { Problem } from "@shorts-studio/domain/problems";
import { Effect, Result, Schema } from "effect";
import type { Context } from "./context.ts";
import { readHistory } from "./history.ts";
import { loadLayouts } from "./layouts.ts";
import type { AttemptHistory } from "./manifest/ports.ts";
import { closedStruct } from "./operation.ts";
import type { ClipTools } from "./render/ports.ts";
import { type ResolvedPhoto, resolveSlidePhoto, SlideImage } from "./slide-photos.ts";

/** What the agent writes for one slide. Loose on purpose: `run` names every slide that's wrong. */
export const SlideInput = closedStruct(
	{
		role: SlideRole.annotate({ description: "hook (first), point, proof, or cta (last)" }),
		title: Schema.String.annotate({ description: "One line: at most 8 words and 60 characters." }),
		body: Schema.optionalKey(
			Schema.String.annotate({ description: "Optional: at most 25 words and 180 characters." }),
		),
		layout: Schema.optionalKey(
			Schema.String.annotate({
				description:
					"A slide layout from layout list; photo-bottom with an image, text-only without.",
			}),
		),
		image: Schema.optionalKey(SlideImage),
		focus: Schema.optionalKey(
			closedStruct(Focus.fields, "A focus").annotate({
				description: "Where the crop sits: 0 at the left or top, 1 at the right or bottom.",
			}),
		),
	},
	"A slide",
);
export type SlideInput = typeof SlideInput.Type;

export const SLIDE_ITEM =
	'{"role": "hook", "title": "…", "body": "…", "layout": "photo-bottom", "image": {"beat": 3}, "focus": {"x": 0.5, "y": 0.4}}';

/** The layout a slide gets when the agent names none. */
export const defaultLayout = (hasPhoto: boolean): string =>
	hasPhoto ? "photo-bottom" : "text-only";

/** Whether each slide layout shows a photo, from the shipped layouts and the fork's own. */
export const slideLayouts = Effect.fn("carousel.slideLayouts")(function* (ctx: Context) {
	const set = yield* loadLayouts(ctx);
	const photoOf: PhotoOfLayout = (name) =>
		set.layouts.find((known) => known.layout.name === name && known.layout.kind === "slide")?.layout
			.photo;
	return photoOf;
});

/** A usage error listing every problem, one a line, so the agent fixes them all in one go. */
export const refuseSlides = (problems: ReadonlyArray<Problem>, fix: string): ShortsError =>
	fail(
		"usage",
		`The slides can't be saved:\n${problems
			.map((problem) => `- ${problem.where}: ${problem.what}`)
			.join("\n")}`,
		fix,
	);

/** The agent's slides as the rules see them, layouts filled in. */
export const draftsOf = (inputs: ReadonlyArray<SlideInput>): ReadonlyArray<SlideDraft> =>
	inputs.map((input) => ({
		role: input.role,
		title: input.title.trim(),
		...(input.body === undefined ? {} : { body: input.body.trim() }),
		layout: input.layout ?? defaultLayout(input.image !== undefined),
		hasPhoto: input.image !== undefined,
	}));

/** The post's slides as the rules see them. */
export const draftsOfSlides = (slides: ReadonlyArray<Slide>): ReadonlyArray<SlideDraft> =>
	slides.map((slide) => ({ ...slide, hasPhoto: slide.photo !== undefined }));

/** Every picture the post's slides hold now, so a copy already made is reused. */
export const photosOf = (post: Post): ReadonlyArray<SlidePhoto> =>
	(post.carousel?.slides ?? []).flatMap((slide) => slide.photo ?? []);

/** The errors that are a slide's own to fix: listed with the other slides' problems. */
const SLIDE_PROBLEMS: ReadonlySet<ErrorCode> = new Set(["usage", "not-found"]);

/**
 * Each input's picture, or the problem with it. Made one after another, since each may run
 * ffmpeg; every slide is tried, so the agent learns about all the bad images at once.
 */
export const resolvePhotos = (
	ctx: Context,
	post: Post,
	images: ReadonlyArray<{ readonly index: number; readonly image: SlideImage | undefined }>,
): Effect.Effect<ReadonlyMap<number, ResolvedPhoto>, ShortsError, ClipTools | AttemptHistory> =>
	Effect.gen(function* () {
		const wanted = images.filter((item) => item.image !== undefined);
		const lines = wanted.length === 0 ? [] : yield* readHistory(ctx, post.slug);
		// Grows as copies are made, so slides sharing a picture in this run copy it once.
		const known = [...photosOf(post)];
		const resolved = new Map<number, ResolvedPhoto>();
		const problems: Array<Problem> = [];
		for (const { index, image } of wanted) {
			const result = yield* Effect.result(
				resolveSlidePhoto(ctx, post, lines, image as SlideImage, known),
			);
			if (Result.isSuccess(result)) {
				resolved.set(index, result.success);
				known.push(result.success.photo);
			} else if (SLIDE_PROBLEMS.has(result.failure.code)) {
				problems.push({ where: `${slideName(index)}, image`, what: result.failure.message });
			} else {
				// A missing ffmpeg or an unwritable folder isn't the slide's to fix: say what it is.
				return yield* Effect.fail(result.failure);
			}
		}
		if (problems.length > 0) {
			return yield* refuseSlides(problems, "Fix each image, then set the slides again.");
		}
		return resolved;
	});

/** A slide from what the agent wrote and its resolved picture. */
export const slideOf = (input: SlideInput, resolved: ResolvedPhoto | undefined): Slide => {
	const focus = input.focus ?? resolved?.focus;
	return {
		role: input.role,
		title: input.title.trim(),
		...(input.body === undefined || input.body.trim() === "" ? {} : { body: input.body.trim() }),
		layout: input.layout ?? defaultLayout(resolved !== undefined),
		...(resolved === undefined ? {} : { photo: resolved.photo }),
		...(focus === undefined ? {} : { focus }),
	};
};

/** Fails with every rule the slides break, or succeeds when there's none. */
export const checkSlides = (
	drafts: ReadonlyArray<SlideDraft>,
	photoOf: PhotoOfLayout,
	fix: string,
): Effect.Effect<void, ShortsError> => {
	const problems = carouselProblems(drafts, photoOf);
	return problems.length === 0 ? Effect.void : Effect.fail(refuseSlides(problems, fix));
};
