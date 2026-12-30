// What a post's outbox folders hold, worked out from the post alone: `review/<slug>/` while a
// draft waits for the user's review, `ready/<slug>/` once something is approved to post. The
// outbox is only copies, so it's never stored: any command can put it back in step.

import type { CarouselPlatform } from "@shorts-studio/manifest";
import { currentReview, type Post } from "@shorts-studio/manifest";
import { copyMarkdown } from "./copy.ts";
import { CoverPlatform } from "./cover.ts";

/** A file of the post's, relative to its folder, with its recorded hash; or text written as is. */
export type OutboxSource =
	| { readonly file: string; readonly hash: string }
	| { readonly text: string };

/** One file an outbox folder holds: its name in that folder (it may hold a `/`) and its source. */
export interface OutboxEntry {
	readonly name: string;
	readonly source: OutboxSource;
}

/** The two folders of one post. An empty list means the folder shouldn't be there. */
export interface OutboxContents {
	readonly review: ReadonlyArray<OutboxEntry>;
	readonly ready: ReadonlyArray<OutboxEntry>;
}

export const OUTBOX_FOLDERS = ["review", "ready"] as const;
export type OutboxFolder = (typeof OUTBOX_FOLDERS)[number];

const NOTHING: OutboxContents = { review: [], ready: [] };

/**
 * `.MOV` → `.mov`: a phone's file list sorts and opens by the lowercase extension. A file with no
 * extension (a dot only in a folder name counts as none) gets `.mp4`.
 */
const extensionOf = (file: string): string => {
	const dot = file.lastIndexOf(".");
	return dot <= file.lastIndexOf("/") ? ".mp4" : file.slice(dot).toLowerCase();
};

/** The video to post: the final one once recorded, otherwise the draft the user approved. */
const videoToPost = (post: Post): ReadonlyArray<OutboxEntry> => {
	if (post.final !== undefined) {
		return [
			{
				name: `video${extensionOf(post.final.file)}`,
				source: { file: post.final.file, hash: post.final.hash },
			},
		];
	}
	const draft = post.draft;
	return draft !== undefined && currentReview(post)?.decision === "approve"
		? [{ name: "video.mp4", source: { file: draft.file, hash: draft.hash } }]
		: [];
};

/** Each approved platform's slides, numbered as they're swiped: `carousel-tiktok/slide-01.png`. */
const approvedSlides = (
	post: Post,
	approved: ReadonlyArray<CarouselPlatform>,
): ReadonlyArray<OutboxEntry> =>
	approved.flatMap((platform) =>
		(post.carousel?.[platform]?.render?.slides ?? []).map((slide) => ({
			name: `carousel-${platform}/${slide.file.slice(slide.file.lastIndexOf("/") + 1)}`,
			source: slide,
		})),
	);

const covers = (post: Post): ReadonlyArray<OutboxEntry> =>
	CoverPlatform.literals.flatMap((platform) => {
		const cover = post.covers?.[platform];
		return cover === undefined
			? []
			: [{ name: `cover-${platform}.png`, source: { file: cover.file, hash: cover.hash } }];
	});

/**
 * What the post's outbox holds now. `approvedCarousels` are the platforms whose current slides the
 * user approved: working that out needs the slides' hash, which the domain doesn't compute.
 * Covers and copy go with something to post, never alone.
 */
export const outboxOf = (
	post: Post,
	approvedCarousels: ReadonlyArray<CarouselPlatform>,
): OutboxContents => {
	if (post.archivedAt !== undefined) return NOTHING;
	const draft = post.draft;
	const review =
		draft !== undefined && currentReview(post) === undefined
			? [{ name: "draft.mp4", source: { file: draft.file, hash: draft.hash } }]
			: [];
	const toPost = [...videoToPost(post), ...approvedSlides(post, approvedCarousels)];
	if (toPost.length === 0) return { review, ready: [] };
	const copy =
		post.copy === undefined ? [] : [{ name: "copy.md", source: { text: copyMarkdown(post.copy) } }];
	return { review, ready: [...toPost, ...copy, ...covers(post)] };
};
