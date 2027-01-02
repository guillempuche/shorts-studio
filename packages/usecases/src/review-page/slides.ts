// Each platform's rendered slides as the review page shows them, with whether the render still
// matches the slides: a post's card shows them, and its inbox entry asks for their review.

import type { Post } from "@shorts-studio/manifest";
import { CarouselPlatform } from "@shorts-studio/manifest";
import type { PlatformSlides } from "@shorts-studio/review-contract";
import { recordedStatusOf } from "../carousel-checks.ts";

/** Each platform's rendered slides, with whether the render still matches the slides. */
export const slidesOf = (post: Post): ReadonlyArray<PlatformSlides> => {
	const carousel = post.carousel;
	if (carousel === undefined) return [];
	return CarouselPlatform.literals.flatMap((platform) => {
		const render = carousel[platform]?.render;
		if (render === undefined) return [];
		return [
			{
				platform,
				render: render.id,
				status: recordedStatusOf(carousel, platform),
				titles: render.slides.map((_, i) => carousel.slides[i]?.title ?? ""),
			},
		];
	});
};
