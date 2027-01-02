// What each platform's carousel needs next, for `post show`'s steps: check and render while the
// slides are written, the user's review once they're rendered, the user's notes after a fix
// request, then posting them and recording where. Approving stays the user's: their step names the
// render they look at.

import {
	carouselStatusOf,
	currentCarouselReview,
	slidePartOf,
} from "@shorts-studio/domain/carousel";
import type { NextStep, Problem } from "@shorts-studio/kernel";
import { agentNote, agentStep, userStep } from "@shorts-studio/kernel";
import type { Carousel, CarouselFreshness, CarouselPlatform, Post } from "@shorts-studio/manifest";
import {
	AI_LABEL_REMINDER,
	type CarouselStatus,
	decisionStep,
	needsLabel,
	publishedCarouselOn,
	type SlidesByAi,
	slidesByAi,
} from "@shorts-studio/manifest";

/** The arguments every carousel step takes: Instagram's shape as last rendered, else to fill in. */
const argsOf = (post: Post, carousel: Carousel, platform: CarouselPlatform) => ({
	post: post.slug,
	platform,
	...(platform === "instagram"
		? { aspect: carousel.instagram?.render?.aspect ?? "<4:5 or 3:4>" }
		: {}),
});

/** The `slide_set` argument that changes each part of a slide a problem can be in. */
const PART_FIXES = [
	{ part: "title", arg: { title: "<title>" }, note: "a title that fits" },
	{ part: "body", arg: { body: "<body>" }, note: "a body that fits" },
	{ part: "image", arg: { image: "<image>" }, note: "its image again, or another" },
	{ part: "role", arg: { role: "<role>" }, note: "the first slide's is hook, the last one's cta" },
	{ part: "layout", arg: { layout: "<layout>" }, note: "a slide layout from layout list" },
] as const;

/** The part in `PART_FIXES` that fixes a problem in `part`, as its `where` names it. */
const fixedPartOf = (part: string | undefined): string => {
	// Only a wrong role is a problem of the slide as a whole.
	if (part === undefined) return "role";
	// A layout's own problem goes by the layout's name.
	return PART_FIXES.some((fix) => fix.part === part) ? part : "layout";
};

/** The calls that fix `problems`, one for each part of a slide they're in, however many there are. */
export const slideFixSteps = (
	slug: string,
	problems: ReadonlyArray<Problem>,
): ReadonlyArray<NextStep> => {
	const places = problems.map(({ where }) => slidePartOf(where));
	const slideSteps = PART_FIXES.flatMap(({ part, arg, note }) => {
		const slides = places.flatMap((place) =>
			place !== undefined && fixedPartOf(place.part) === part ? [place.slide] : [],
		);
		const [first, ...others] = new Set(slides);
		if (first === undefined) return [];

		return [
			agentStep(
				"slide_set",
				{ post: slug, slide: others.length === 0 ? first : "<slide>", ...arg },
				{
					note: others.length === 0 ? note : `${note}, on slides ${[first, ...others].join(", ")}`,
				},
			),
		];
	});

	// A problem of the whole carousel, such as too few slides, needs the slides set again.
	return places.includes(undefined)
		? [agentStep("carousel_set", { post: slug, slides: "<slides>" }), ...slideSteps]
		: slideSteps;
};

/**
 * What to do about slides with a cut word, before the user reviews them. Nothing once they
 * decided: a change would undo that.
 */
export const cutWordSteps = (
	slug: string,
	cutWords: ReadonlyArray<Problem>,
	status: CarouselStatus,
): ReadonlyArray<NextStep> =>
	status === "approved" || status === "rejected"
		? []
		: slideFixSteps(slug, cutWords).map((step) => ({
				...step,
				note: `a word is cut (see warnings): ${step.note}. It can stay if the user has seen it and is happy`,
			}));

/** The user's review of the render they look at, named so a newer render can't be approved unseen. */
const reviewStep = (post: Post, carousel: Carousel, platform: CarouselPlatform): NextStep => {
	const render = carousel[platform]?.render?.id ?? "<render>";
	return decisionStep(
		`carousel review --post ${post.slug} --platform ${platform} --render ${render} --decision <decision>`,
		`these are the ${platform} slides, in carousel/${platform}/`,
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

/** One platform's steps until its carousel is recorded, from its status. */
export const platformSteps = (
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
			return postSteps(post, platform);
	}
};

/** What the user does about the AI label while uploading slides, when they may need it. */
const labelReminder = (slides: SlidesByAi): string | undefined => {
	if (slides.made.length > 0) return AI_LABEL_REMINDER;
	return needsLabel(slides)
		? "when uploading, the user turns on the platform's AI label if AI made any of the pictures and they look real"
		: undefined;
};

/** Once the slides are approved: the user posts them, then the agent records where. */
const postSteps = (post: Post, platform: CarouselPlatform): ReadonlyArray<NextStep> => {
	const reminder = labelReminder(slidesByAi(post));
	return [
		userStep(
			undefined,
			`the ${platform} slides are approved: post them from carousel/${platform}/${reminder === undefined ? "" : `; ${reminder}`}`,
		),
		agentStep(
			"post_publish",
			{
				post: post.slug,
				platform,
				what: "carousel",
				url: "<url>",
				...(reminder === undefined ? {} : { aiLabel: "<on|off>" }),
			},
			{
				note:
					reminder === undefined
						? "once the user has posted them"
						: "once the user has posted them; ask them whether they turned the AI label on, and pass their answer as --ai-label (off when AI made none of the pictures)",
			},
		),
		dropStep(post, platform),
	];
};

const dropStep = (post: Post, platform: CarouselPlatform): NextStep =>
	agentStep(
		"carousel_remove",
		{ post: post.slug, platform },
		{ or: true, note: `only if the user won't post the slides on ${platform}` },
	);

/** Once the carousel is up, whatever happens to its slides since. */
const numbersStep = (post: Post, platform: CarouselPlatform, or: boolean): NextStep =>
	agentStep(
		"post_stats",
		{ post: post.slug, platform, what: "carousel", views: "<views>" },
		{
			or,
			note: "once the platform's insights show numbers; any of likes, comments, shares, saves, follows too",
		},
	);

/** The platforms whose slides the user hasn't posted yet, in the carousel's order. */
const platformsToPost = (post: Post): ReadonlyArray<CarouselPlatform> =>
	(post.carousel?.platforms ?? []).filter(
		(platform) => publishedCarouselOn(post, platform) === undefined,
	);

/**
 * Every platform's carousel steps: those still to post, in the carousel's order, then the numbers
 * of those that are up. Slides changed or removed after posting leave only the numbers.
 */
export const carouselStepsOf = (
	post: Post,
	fresh: Readonly<Partial<Record<CarouselPlatform, CarouselFreshness>>>,
): ReadonlyArray<NextStep> => {
	const carousel = post.carousel;
	const published = post.publishedCarousels ?? [];
	const toPost =
		carousel === undefined
			? []
			: platformsToPost(post).flatMap((platform) => {
					const steps = platformSteps(post, carousel, platform, fresh[platform]);
					// A carousel is for both platforms unless told otherwise, so with one up the other may
					// never have been wanted. Approved and rejected slides already offer to drop it.
					const offersDrop = steps.some((step) => step.tool === "carousel_remove");
					return published.length === 0 || offersDrop
						? steps
						: [...steps, dropStep(post, platform)];
				});
	return [...toPost, ...published.map(({ platform }, i) => numbersStep(post, platform, i > 0))];
};

/**
 * Whether a carousel still waits on someone: the agent's fixes, the user's review, or being posted
 * and recorded. Not a post to archive yet, since an archived one records nothing.
 */
export const carouselInProgress = (
	post: Post,
	fresh: Readonly<Partial<Record<CarouselPlatform, CarouselFreshness>>>,
): boolean => {
	const carousel = post.carousel;
	return (
		carousel !== undefined &&
		platformsToPost(post).some(
			(platform) =>
				carouselStatusOf(carousel, platform, fresh[platform]?.matches ?? false) !== "rejected",
		)
	);
};
