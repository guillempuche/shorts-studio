// A post as the review page shows it, as one card: what waits on the user, the draft and the beats
// it showed, a board of the post's beats, how many sheets the strip of beats has, each platform's
// slides and the covers, the notes waiting, and the commands only the user runs to decide. Read
// fresh on every request, so the page never shows a stale post.

import { continuityOf, GAP_SHORT_WORDS, referencesFor } from "@shorts-studio/domain/continuity";
import { CoverPlatform } from "@shorts-studio/domain/cover";
import { motionOf } from "@shorts-studio/domain/story/numbers";
import type { Context, DraftBeat, Focus } from "@shorts-studio/manifest";
import {
	type AttemptLine,
	attemptsOf,
	type Beat,
	CLIP_WORDS,
	CONTINUES_WORDS,
	FRESH_START_WORDS,
	type HistoryLine,
	isLook,
	isScriptApproved,
	MOMENT_WORDS,
	MOTION_WORDS,
	modeOf,
	type Post,
	postDir,
	readHistory,
	readPost,
	stageOf,
	worldNameOf,
} from "@shorts-studio/manifest";
import type {
	BoardBeat,
	BoardPicture,
	PlatformSlides,
	PostView,
} from "@shorts-studio/review-contract";
import { Effect } from "effect";
import type { SentWorld } from "../image-look.ts";
import { usd } from "../money.ts";
import { canExport, midjourneyLineFor, readExportRecord } from "../operations/image-export.ts";
import { nextOf } from "../operations/post.ts";
import { contextForPage } from "../post-brand.ts";
import { sheetCount } from "./files.ts";
import { decisionsOf } from "./inbox.ts";
import { draftBeatsShown } from "./notes.ts";
import { slidesOf } from "./slides.ts";

/** The review commands for what the page shows, as the user types them. */
const decidingCommands = (
	post: Post,
	slides: ReadonlyArray<PlatformSlides>,
): ReadonlyArray<string> => [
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

/** A picture's crop, left out when it has none. */
const focusField = (focus: Focus | undefined) => (focus === undefined ? {} : { focus });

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
		...focusField(beat?.image?.focus),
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
				...focusField(attempt.id === beat?.image?.attempt ? beat?.image?.focus : attempt.focus),
				...(attempt.world === undefined ? {} : { world: attempt.world }),
				...(plain
					? {}
					: {
							model: attempt.model,
							...(attempt.seed === undefined ? {} : { seed: attempt.seed }),
							...(attempt.usd === undefined ? {} : { cost: usd(attempt.usd) }),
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

/** `post` as the page shows it, judged by the post's own brand. */
export const postViewOf = (pageCtx: Context, post: Post) =>
	Effect.gen(function* () {
		const ctx = yield* contextForPage(pageCtx, post.brand, true);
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
			...(yield* decisionsOf(ctx, post)),
			board: yield* withMidjourneyLines(ctx, post, boardOf(post, beats, lines)),
			next: (yield* nextOf(ctx, post, { onPage: true })).next,
			decide: archived ? [] : decidingCommands(post, slides),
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
