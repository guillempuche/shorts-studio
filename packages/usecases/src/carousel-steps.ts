// What each platform's carousel needs next, for `post show`'s steps: check and render while the
// slides are written, the user's review once they're rendered, the user's notes after a fix
// request. Approving stays the user's: their step names the render they look at.

import { AI_LABEL_REMINDER, aiPartsOf } from "@shorts-studio/domain/ai-parts";
import { carouselStatusOf, currentCarouselReview } from "@shorts-studio/domain/carousel";
import type { Carousel, CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";
import type { NextStep } from "@shorts-studio/kernel";
import { agentNote, agentStep, userStep } from "@shorts-studio/kernel";
import type { CarouselFreshness } from "./manifest/freshness.ts";

/** A post that's only a carousel: no script, audio or beats, so no video steps either. */
export const isCarouselOnly = (post: Post): boolean =>
	post.carousel !== undefined &&
	post.script === undefined &&
	post.audio === undefined &&
	post.beats === undefined;

/** The arguments every carousel step takes: Instagram's shape as last rendered, else to fill in. */
const argsOf = (post: Post, carousel: Carousel, platform: CarouselPlatform) => ({
	post: post.slug,
	platform,
	...(platform === "instagram"
		? { aspect: carousel.instagram?.render?.aspect ?? "<4:5 or 3:4>" }
		: {}),
});

/**
 * Whether a slide may show a picture AI made: the post's video shows AI images or clips, and a
 * slide shows one of the post's own pictures, not a file the user brought. Slides have no sound,
 * so AI audio doesn't count. A reminder, so it errs toward reminding.
 */
const mayShowAi = (post: Post, carousel: Carousel): boolean => {
	const { images, clips } = aiPartsOf(post);
	return (
		images.length + clips.length > 0 &&
		carousel.slides.some((slide) => slide.photo !== undefined && slide.photo.source !== "file")
	);
};

/** The user's review of the render they look at, named so a newer render can't be approved unseen. */
const reviewStep = (post: Post, carousel: Carousel, platform: CarouselPlatform): NextStep => {
	const render = carousel[platform]?.render?.id ?? "<render>";
	return userStep(
		`carousel review --post ${post.slug} --platform ${platform} --render ${render} --decision <decision>`,
		`the user looks at carousel/${platform}/ and decides in their own terminal`,
	);
};

/** The user's notes on the slides, one step each. */
const fixNotes = (post: Post, carousel: Carousel, platform: CarouselPlatform) => {
	const review = currentCarouselReview(carousel, platform);
	return [
		...(review?.note === undefined
			? []
			: [agentNote(`the user's note on the ${platform} carousel: "${review.note}"`)]),
		...(review?.slideNotes ?? []).map(({ slide, title, note, render }) =>
			agentNote(
				render === undefined
					? `${platform} slide ${slide} ("${title}"): "${note}": change it with slide set --post ${post.slug} --slide ${slide}`
					: `${platform} slide "${title}", slide ${slide} of an earlier render (${render}): "${note}": find that slide by its title now, then change it with slide set --post ${post.slug} --slide <its number>`,
			),
		),
	];
};

/** One platform's steps, from its status. */
const platformSteps = (
	post: Post,
	carousel: Carousel,
	platform: CarouselPlatform,
	fresh: CarouselFreshness | undefined,
): ReadonlyArray<NextStep> => {
	const args = argsOf(post, carousel, platform);
	const checkThenRender = [agentStep("carousel_check", args), agentStep("carousel_render", args)];
	switch (carouselStatusOf(carousel, platform, fresh?.matches ?? false)) {
		case "written":
			return checkThenRender;
		// A new look renders again before the review, as a draft's does.
		case "rendered":
			return fresh?.lookChanged
				? [agentStep("carousel_render", args), reviewStep(post, carousel, platform)]
				: [reviewStep(post, carousel, platform)];
		// The notes come first; rendering does nothing until a fix (or a new look) changes something.
		case "needs-fix":
			return fresh?.matches && !fresh.lookChanged
				? [
						...fixNotes(post, carousel, platform),
						agentNote(
							`once the fixes are made, check and render the ${platform} slides again: carousel render --post ${post.slug} --platform ${platform}`,
						),
					]
				: [...fixNotes(post, carousel, platform), ...checkThenRender];
		case "rejected":
			return [
				userStep(
					undefined,
					`the user rejected the ${platform} carousel: ask them whether to rework it (carousel set) or drop it`,
				),
				agentStep(
					"carousel_remove",
					{ post: post.slug, platform },
					{ note: "only if the user chose to drop it" },
				),
			];
		case "approved":
			return [
				userStep(
					undefined,
					mayShowAi(post, carousel)
						? `the ${platform} slides are approved: post them from carousel/${platform}/; ${AI_LABEL_REMINDER}`
						: `the ${platform} slides are approved: post them from carousel/${platform}/`,
				),
			];
	}
};

/** Every platform's carousel steps, in the carousel's platform order. */
export const carouselStepsOf = (
	post: Post,
	fresh: Readonly<Partial<Record<CarouselPlatform, CarouselFreshness>>>,
): ReadonlyArray<NextStep> => {
	const carousel = post.carousel;
	if (carousel === undefined) return [];
	return carousel.platforms.flatMap((platform) =>
		platformSteps(post, carousel, platform, fresh[platform]),
	);
};

/** Whether a carousel still waits on the user's review or the agent's fixes: not a post to archive yet. */
export const carouselInProgress = (
	post: Post,
	fresh: Readonly<Partial<Record<CarouselPlatform, CarouselFreshness>>>,
): boolean => {
	const carousel = post.carousel;
	if (carousel === undefined) return false;
	return carousel.platforms.some((platform) => {
		const status = carouselStatusOf(carousel, platform, fresh[platform]?.matches ?? false);
		return status !== "approved" && status !== "rejected";
	});
};
