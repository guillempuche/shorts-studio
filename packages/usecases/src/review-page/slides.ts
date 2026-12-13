// Each platform's rendered slides as the review page shows them, with whether the render still
// matches the slides: a post's card shows them, and its inbox entry asks for their review.

import { type CarouselStatus, carouselStatusOf } from "@shorts-studio/domain/carousel";
import { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";
import { carouselInputHash } from "../carousel-checks.ts";

export interface PlatformSlides {
	readonly platform: CarouselPlatform;
	/** The render the page shows, which a slide note and the review name. */
	readonly render: string;
	readonly status: CarouselStatus;
	readonly titles: ReadonlyArray<string>;
}

/** Each platform's rendered slides, with whether the render still matches the slides. */
export const slidesOf = (post: Post): ReadonlyArray<PlatformSlides> => {
	const carousel = post.carousel;
	if (carousel === undefined) return [];
	return CarouselPlatform.literals.flatMap((platform) => {
		const render = carousel[platform]?.render;
		if (render === undefined) return [];
		const matches = render.inputHash === carouselInputHash(carousel.slides, render);
		return [
			{
				platform,
				render: render.id,
				status: carouselStatusOf(carousel, platform, matches),
				titles: render.slides.map((_, i) => carousel.slides[i]?.title ?? ""),
			},
		];
	});
};
