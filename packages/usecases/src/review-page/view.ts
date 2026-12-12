// A post as the review page shows it, as one card: what waits on the user, the draft and the beats
// it showed, a board of the post's beats, how many sheets the strip of beats has, each platform's
// slides and the covers, the notes waiting, and the commands only the user runs to decide. Read
// fresh on every request, so the page never shows a stale post.

import { CoverPlatform } from "@shorts-studio/domain/cover";
import { type Beat, type Post, type Stage, stageOf } from "@shorts-studio/domain/post";
import type { DraftBeat, DraftNote, SlideWaitingNote } from "@shorts-studio/domain/review-notes";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { nextOf } from "../operations/post.ts";
import { contextForBrand } from "../post-brand.ts";
import { postDir, readPost } from "../post-store.ts";
import { sheetCount } from "./files.ts";
import { entriesOf, type InboxEntry } from "./inbox.ts";
import { draftBeatsShown } from "./notes.ts";
import { type PlatformSlides, slidesOf } from "./slides.ts";

/** A beat on the card's board: its words, where it is in the draft, its prompt and its picture. */
export interface BoardBeat {
	readonly beat: number;
	readonly text: string;
	/** Its first and last frame in the draft, when the draft recorded them. */
	readonly frames?: { readonly first: number; readonly last: number };
	readonly prompt?: string;
	/** Its current picture's hash, which the page sends with `files/:slug/beats/:n`. */
	readonly picture?: string;
}

export interface PostView {
	readonly slug: string;
	/** The post's working title, when it has one: what the page names it by. */
	readonly title?: string;
	readonly stage: Stage;
	readonly archived: boolean;
	/** What waits on the user, in the order the day goes: script, attempts, draft, slides. */
	readonly entries: ReadonlyArray<InboxEntry>;
	/** The beats as the draft showed them, or the post's beats before there's a draft. */
	readonly board: ReadonlyArray<BoardBeat>;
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

/** A beat of the board, with its prompt and picture from the post's beat of that number. */
const boardBeatOf = (
	beat: number,
	text: string,
	postBeat: Beat | undefined,
	frames?: BoardBeat["frames"],
): BoardBeat => ({
	beat,
	text,
	...(frames === undefined ? {} : { frames }),
	...(postBeat?.prompt === undefined ? {} : { prompt: postBeat.prompt }),
	...(postBeat?.image === undefined ? {} : { picture: postBeat.image.hash }),
});

/** The board: the beats the draft showed, else the post's own beats. */
export const boardOf = (
	post: Post,
	shown: ReadonlyArray<DraftBeat> | undefined,
): ReadonlyArray<BoardBeat> => {
	const postBeats = post.beats?.items ?? [];
	if (shown === undefined) return postBeats.map((b) => boardBeatOf(b.index, b.text, b));
	return shown.map((b) =>
		boardBeatOf(
			b.beat,
			b.text,
			postBeats.find((own) => own.index === b.beat),
			{ first: b.firstFrame, last: b.lastFrame },
		),
	);
};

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
			// The page's own context, as `apply.ts` checks versions with: a brand's voices would change them.
			entries: yield* entriesOf(pageCtx, post),
			board: boardOf(post, beats),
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
