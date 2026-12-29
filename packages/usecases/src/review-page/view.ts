// A post as the review page shows it, as one card: what waits on the user, the draft and the beats
// it showed, a board of the post's beats, how many sheets the strip of beats has, each platform's
// slides and the covers, the notes waiting, and the commands only the user runs to decide. Read
// fresh on every request, so the page never shows a stale post.

import {
	type AttemptLine,
	attemptsOf,
	type HistoryLine,
	isLook,
} from "@shorts-studio/domain/attempts";
import { continuityOf, GAP_SHORT_WORDS, referencesFor } from "@shorts-studio/domain/continuity";
import { CoverPlatform } from "@shorts-studio/domain/cover";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import { type Mode, modeOf } from "@shorts-studio/domain/mode";
import {
	CLIP_WORDS,
	CONTINUES_WORDS,
	FRESH_START_WORDS,
	MOMENT_WORDS,
	MOTION_WORDS,
} from "@shorts-studio/domain/plain-words";
import {
	type Beat,
	isScriptApproved,
	type Post,
	type Stage,
	stageOf,
} from "@shorts-studio/domain/post";
import type { DraftBeat, DraftNote, SlideWaitingNote } from "@shorts-studio/domain/review-notes";
import { motionOf } from "@shorts-studio/domain/story/numbers";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import type { SentWorld } from "../image-look.ts";
import { canExport, midjourneyLineFor, readExportRecord } from "../operations/image-export.ts";
import { nextOf } from "../operations/post.ts";
import { contextForBrand } from "../post-brand.ts";
import { postDir, readPost } from "../post-store.ts";
import { sheetCount } from "./files.ts";
import { entriesOf, type InboxEntry } from "./inbox.ts";
import { draftBeatsShown } from "./notes.ts";
import { type PlatformSlides, slidesOf } from "./slides.ts";

/** An image made for a beat, as its tile lists it. */
export interface BoardAttempt {
	readonly id: string;
	/** The image the beat shows now. */
	readonly current: boolean;
	readonly world?: string;
	/** Shown outside storyteller only, like the seed and the cost. */
	readonly model?: string;
	readonly seed?: number;
	readonly usd?: number;
}

/** A picture that goes with the beat's image request, as approved: a character's or a world's. */
export interface BoardPicture {
	readonly kind: "character" | "world";
	readonly name: string;
	readonly hash: string;
}

/**
 * A beat on the card's board: its words, where it is in the draft, its prompt and its picture,
 * and how it's made. Moment, motion and continuity come in the post's words: plain on a
 * storyteller post, the CLI's own on others.
 */
export interface BoardBeat {
	readonly beat: number;
	readonly text: string;
	/** Its first and last frame in the draft, when the draft recorded them. */
	readonly frames?: { readonly first: number; readonly last: number };
	readonly prompt?: string;
	/** Its current picture's hash, which the page sends with `files/:slug/beats/:n`. */
	readonly picture?: string;
	readonly moment?: string;
	readonly motion: string;
	readonly world?: string;
	readonly characters: ReadonlyArray<string>;
	/** The approved pictures its request sends; none before the script is approved. */
	readonly pictures: ReadonlyArray<BoardPicture>;
	/** Whether, and how, it carries on from the beat before. */
	readonly continues?: string;
	/** Every image made for it, oldest first; looks offered for the opening are picked apart. */
	readonly attempts: ReadonlyArray<BoardAttempt>;
	/**
	 * Its line to paste into Midjourney, on a post the user exported for it with an approved
	 * script: someone without a Midjourney account never exports, and never sees a button.
	 */
	readonly midjourney?: string;
}

export interface PostView {
	readonly slug: string;
	/** How the person works on it: the board speaks plain words on a storyteller post. */
	readonly mode: Mode;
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

/** How a beat carries on from the one before, in the post's words; undefined when it doesn't. */
const continuesWords = (post: Post, beat: Beat, plain: boolean): string | undefined => {
	const continuity = continuityOf(post, beat);
	if (continuity === undefined) return undefined;
	if ("reference" in continuity)
		return plain ? CONTINUES_WORDS : `continues from beat ${continuity.reference.beat}`;
	return plain ? FRESH_START_WORDS : `continues, but not sent: ${GAP_SHORT_WORDS[continuity.gap]}`;
};

/**
 * How the beat is made, in the post's words, and every image made for it. `beat` is undefined for
 * a beat the draft showed that the post no longer has.
 */
const madeOf = (
	post: Post,
	beat: Beat | undefined,
	images: ReadonlyArray<AttemptLine>,
): Omit<BoardBeat, "beat" | "text" | "frames"> => {
	const plain = modeOf(post) === "storyteller";
	const motion = motionOf(beat?.moment, beat?.motion).type;
	const world = beat === undefined ? post.world : worldNameOf(post, beat);
	const continues = beat === undefined ? undefined : continuesWords(post, beat, plain);
	const approved = beat === undefined ? [] : referencesFor(post, beat);
	return {
		...(beat?.prompt === undefined ? {} : { prompt: beat.prompt }),
		...(beat?.image === undefined ? {} : { picture: beat.image.hash }),
		...(beat?.moment === undefined
			? {}
			: { moment: plain ? MOMENT_WORDS[beat.moment] : beat.moment }),
		motion:
			beat?.clip !== undefined
				? plain
					? CLIP_WORDS
					: "clip"
				: plain
					? MOTION_WORDS[motion]
					: motion,
		...(world === undefined ? {} : { world }),
		characters: beat?.characters ?? [],
		pictures: approved.flatMap(
			(ref): ReadonlyArray<BoardPicture> =>
				"character" in ref
					? [{ kind: "character", name: ref.character, hash: ref.hash }]
					: "world" in ref
						? [{ kind: "world", name: ref.world, hash: ref.hash }]
						: [],
		),
		...(continues === undefined ? {} : { continues }),
		attempts: images
			.filter((attempt) => attempt.beat === beat?.index)
			.map((attempt) => ({
				id: attempt.id,
				current: attempt.id === beat?.image?.attempt,
				...(attempt.world === undefined ? {} : { world: attempt.world }),
				...(plain
					? {}
					: {
							model: attempt.model,
							...(attempt.seed === undefined ? {} : { seed: attempt.seed }),
							...(attempt.usd === undefined ? {} : { usd: attempt.usd }),
						}),
			})),
	};
};

/** The board: the beats the draft showed, else the post's own beats. */
export const boardOf = (
	post: Post,
	shown: ReadonlyArray<DraftBeat> | undefined,
	lines: ReadonlyArray<HistoryLine> = [],
): ReadonlyArray<BoardBeat> => {
	const postBeats = post.beats?.items ?? [];
	// Looks offered for the opening are picked as a look, so the board leaves them out, except the
	// one the opening shows now.
	const pickedAsLook = isLook(post, lines);
	const shownNow = new Set(postBeats.map((beat) => beat.image?.attempt));
	const images = attemptsOf(lines).filter(
		(attempt) => attempt.job === "image" && (!pickedAsLook(attempt) || shownNow.has(attempt.id)),
	);
	if (shown === undefined)
		return postBeats.map((b) => ({ beat: b.index, text: b.text, ...madeOf(post, b, images) }));
	return shown.map((b) => ({
		beat: b.beat,
		text: b.text,
		frames: { first: b.firstFrame, last: b.lastFrame },
		...madeOf(
			post,
			postBeats.find((own) => own.index === b.beat),
			images,
		),
	}));
};

/**
 * The board with each beat's Midjourney line, on a post exported for Midjourney whose script is
 * approved. A line that can't be made now (a world gone) is left off: the page only offers it.
 */
const withMidjourneyLines = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	board: ReadonlyArray<BoardBeat>,
) {
	if (!isScriptApproved(post) || readExportRecord(ctx, post.slug) === undefined) return board;
	const worlds = new Map<string, SentWorld>();
	return yield* Effect.forEach(board, (shown) => {
		const beat = post.beats?.items.find((own) => own.index === shown.beat);
		if (beat === undefined || !canExport(beat)) return Effect.succeed(shown);
		return midjourneyLineFor(ctx, post, beat, worlds).pipe(
			Effect.map((made): BoardBeat => ({ ...shown, midjourney: made.line })),
			Effect.orElseSucceed(() => shown),
		);
	});
});

/** `post` as the page shows it, its next step judged by the post's own brand. */
export const postViewOf = (pageCtx: Context, post: Post) =>
	Effect.gen(function* () {
		const ctx = yield* contextForBrand(pageCtx, post.brand, true);
		const slides = slidesOf(post);
		const beats = draftBeatsShown(ctx, post);
		const archived = post.archivedAt !== undefined;
		const lines = yield* readHistory(ctx, post.slug);
		return {
			slug: post.slug,
			mode: modeOf(post),
			...(post.brief?.title === undefined ? {} : { title: post.brief.title }),
			stage: stageOf(post),
			archived,
			// The page's own context, as `apply.ts` checks versions with: a brand's voices would change them.
			entries: yield* entriesOf(pageCtx, post),
			board: yield* withMidjourneyLines(ctx, post, boardOf(post, beats, lines)),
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
