// A post as the review page shows it: the draft and the beats it showed, how many sheets the strip
// of beats has, each platform's slides and the covers, the notes waiting, and the commands only
// the user runs to decide. Read fresh on every request, so the page never shows a stale post.

import {
	CarouselPlatform,
	type CarouselStatus,
	carouselStatusOf,
} from "@shorts-studio/domain/carousel";
import { CoverPlatform } from "@shorts-studio/domain/cover";
import { type Post, type Stage, stageOf } from "@shorts-studio/domain/post";
import type { DraftBeat, DraftNote, SlideWaitingNote } from "@shorts-studio/domain/review-notes";
import { Effect } from "effect";
import { carouselInputHash } from "../carousel-checks.ts";
import type { Context } from "../context.ts";
import { nextOf } from "../operations/post.ts";
import { contextForBrand } from "../post-brand.ts";
import { postDir, readPost } from "../post-store.ts";
import { sheetCount } from "./files.ts";
import { draftBeatsShown } from "./notes.ts";

export interface PlatformSlides {
	readonly platform: CarouselPlatform;
	/** The render the page shows, which a slide note and the review name. */
	readonly render: string;
	readonly status: CarouselStatus;
	readonly titles: ReadonlyArray<string>;
}

export interface PostView {
	readonly slug: string;
	/** The post's working title, when it has one: what the page names it by. */
	readonly title?: string;
	readonly stage: Stage;
	readonly archived: boolean;
	/** What happens next, as `post show` says it. */
	readonly next: string;
	/** The commands that record the user's decisions, for them to run in their own terminal. */
	readonly decide: ReadonlyArray<string>;
	readonly draft?: {
		readonly hash: string;
		readonly durationSec: number;
		/** Unknown for a draft from before drafts recorded their beats that's since gone stale. */
		readonly beats?: ReadonlyArray<DraftBeat>;
	};
	readonly sheets: number;
	readonly slides: ReadonlyArray<PlatformSlides>;
	readonly covers: ReadonlyArray<CoverPlatform>;
	readonly notes: {
		readonly draft: ReadonlyArray<DraftNote>;
		readonly slides: ReadonlyArray<SlideWaitingNote>;
	};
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

/** The review commands for what the page shows, as the user types them. */
const decisionsOf = (post: Post, slides: ReadonlyArray<PlatformSlides>): ReadonlyArray<string> => [
	...(post.draft === undefined
		? []
		: [`shorts-studio post review --post ${post.slug} --decision approve|fix|reject`]),
	...slides.map(
		({ platform, render }) =>
			`shorts-studio carousel review --post ${post.slug} --platform ${platform} --render ${render} --decision approve|fix|reject`,
	),
];

/** `post` as the page shows it, its next step judged by the post's own brand. */
export const postViewOf = (pageCtx: Context, post: Post) =>
	Effect.gen(function* () {
		const ctx = yield* contextForBrand(pageCtx, post.brand, true);
		const slides = slidesOf(post);
		const beats = draftBeatsShown(ctx, post);
		const archived = post.archivedAt !== undefined;
		return {
			slug: post.slug,
			...(post.brief?.title === undefined ? {} : { title: post.brief.title }),
			stage: stageOf(post),
			archived,
			next: (yield* nextOf(ctx, post)).next,
			decide: archived ? [] : decisionsOf(post, slides),
			...(post.draft === undefined
				? {}
				: {
						draft: {
							hash: post.draft.hash,
							durationSec: post.draft.durationSec,
							...(beats === undefined ? {} : { beats }),
						},
					}),
			sheets: sheetCount(postDir(ctx, post.slug)),
			slides,
			covers: CoverPlatform.literals.filter((platform) => post.covers?.[platform] !== undefined),
			notes: {
				draft: post.waitingNotes?.draft ?? [],
				slides: post.waitingNotes?.slides ?? [],
			},
		} satisfies PostView;
	});

/** The post `slug` as the page shows it, read now. */
export const readPostView = (ctx: Context, slug: string) =>
	Effect.flatMap(readPost(ctx, slug), (post) => postViewOf(ctx, post));
