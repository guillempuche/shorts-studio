// The review page's inbox: everything waiting on the user across the posts it serves. A script
// to approve, a draft to review, a beat's image attempts to judge, a carousel to review. Each
// entry carries the version of what it shows, which the page sends back with the user's choice,
// so a choice made on something that changed since is refused (apply.ts).

import { join } from "node:path";
import { hashOf, readText, reportOf, type ShortsError } from "@shorts-studio/kernel";
import type {
	AttemptHistory,
	CarouselPlatform,
	Context,
	DraftNote,
	SlideWaitingNote,
} from "@shorts-studio/manifest";
import {
	approvalOf,
	attemptsOf,
	type Beat,
	draftSoundWarning,
	type HistoryLine,
	isLook,
	isScriptApproved,
	looksWaiting,
	offersOf,
	openingPrompt,
	type Post,
	picturesOf,
	postDir,
	readHistory,
	readPost,
	stageOf,
	verdictsOf,
	worldNameOf,
	worldsOfPost,
} from "@shorts-studio/manifest";
import { Effect } from "effect";
import { approvedVoicesOf } from "../operations/script.ts";
import { contextForPage } from "../post-brand.ts";
import { type ApprovedBefore, approvalAgainOf } from "./approval-gaps.ts";
import { slidesOf } from "./slides.ts";

/** A beat as the script's approval shows it. */
export interface ScriptBeat {
	readonly beat: number;
	readonly prompt?: string;
	readonly world?: string;
	readonly characters: ReadonlyArray<string>;
}

/** Reference pictures that go out with the beats: a character's or a world's, by hash. */
export interface PictureSet {
	readonly kind: "character" | "world";
	readonly name: string;
	readonly pictures: ReadonlyArray<string>;
}

export interface ScriptEntry {
	readonly kind: "script";
	readonly post: string;
	readonly version: string;
	readonly text: string;
	readonly hook?: string;
	readonly beats: ReadonlyArray<ScriptBeat>;
	readonly pictures: ReadonlyArray<PictureSet>;
	/** Why it can't be approved as it is, such as a character with no pictures. */
	readonly problem?: string;
	/** Set on a script approved before: what changed since. The page then shows it to read only. */
	readonly again?: ApprovedBefore;
}

export interface DraftEntry {
	readonly kind: "draft";
	readonly post: string;
	readonly version: string;
	readonly notes: ReadonlyArray<DraftNote>;
	/** The draft plays someone else's sound: what may happen and what the user can do. */
	readonly soundWarning?: string;
}

/** One image attempt, as the page shows it beside the others. */
export interface AttemptShown {
	readonly id: string;
	readonly at: string;
	readonly model: string;
	readonly prompt?: string;
	readonly world?: string;
}

export interface AttemptsEntry {
	readonly kind: "attempts";
	readonly post: string;
	readonly beat: number;
	/** The attempt the beat shows now, or "none". */
	readonly version: string;
	readonly current?: AttemptShown;
	/** Attempts made for the beat that nobody picked or rejected. */
	readonly candidates: ReadonlyArray<AttemptShown>;
}

/** A look offered for the opening, as the page shows it beside the others. */
export interface OfferShown {
	readonly id: string;
	readonly world: string;
	/** What it cost; unknown for a look whose cost wasn't recorded. */
	readonly usd?: number;
}

/** A post whose opening was offered in a few looks, waiting for the user to pick one. */
export interface LookEntry {
	readonly kind: "look";
	readonly post: string;
	/** The looks offered, by attempt: a new one changes what the user picks from. */
	readonly version: string;
	readonly offers: ReadonlyArray<OfferShown>;
}

export interface CarouselEntry {
	readonly kind: "carousel";
	readonly post: string;
	readonly platform: CarouselPlatform;
	/** The render the slides come from. */
	readonly version: string;
	readonly titles: ReadonlyArray<string>;
	readonly notes: ReadonlyArray<SlideWaitingNote>;
}

/** Every entry also carries its post's working title, when it has one, for the page to name it by. */
export type InboxEntry = (ScriptEntry | LookEntry | DraftEntry | AttemptsEntry | CarouselEntry) & {
	readonly title?: string;
};

/** A post that couldn't be read, so the inbox says so instead of leaving it out silently. */
export interface InboxProblem {
	readonly post: string;
	readonly message: string;
}

export interface Inbox {
	readonly entries: ReadonlyArray<InboxEntry>;
	readonly problems: ReadonlyArray<InboxProblem>;
}

/**
 * The version of everything the script's approval covers: what `approvalOf` records of the post,
 * so the two can't drift apart, with the hook, the characters' and worlds' pictures and the voices.
 * A change to any of them, by an edit, another audio or a picture added since, makes a choice on
 * the old one stale. `ctx` is the post's own (`contextForPage`), since the voices are its brand's.
 */
export const scriptVersionOf = (ctx: Context, post: Post): Effect.Effect<string> =>
	Effect.map(Effect.result(picturesToShow(ctx, post)), (pictures) =>
		hashOf(
			approvalOf(post),
			post.script?.hook,
			pictures._tag === "Success" ? pictures.success : pictures.failure.message,
			approvedVoicesOf(ctx, post.script?.spoken?.voices ?? []),
		).slice(0, 16),
	);

/** The attempt a beat's image shows now: what a pick or rejection on that beat was made against. */
export const beatImageVersionOf = (beat: Beat | undefined): string =>
	beat?.image?.attempt ?? "none";

const shownOf = (line: ReturnType<typeof attemptsOf>[number]): AttemptShown => ({
	id: line.id,
	at: line.at,
	model: line.model,
	...(line.prompt === undefined ? {} : { prompt: line.prompt }),
	...(line.world === undefined ? {} : { world: line.world }),
});

/** Each beat with image attempts nobody judged, beside the image it shows now. */
export const attemptEntriesOf = (
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
): ReadonlyArray<AttemptsEntry> => {
	const verdicts = verdictsOf(lines);
	const images = attemptsOf(lines).filter((a) => a.job === "image" && a.beat !== undefined);
	const pickedAsLook = isLook(post, lines);
	return (post.beats?.items ?? []).flatMap((beat) => {
		// A picked look is the opening's image; offered looks are picked with world pick, never
		// judged as the opening's attempts.
		const current = images.find((a) => a.id === beat.image?.attempt);
		const candidates = images.filter(
			(a) =>
				a.beat === beat.index && a.id !== current?.id && !verdicts.has(a.id) && !pickedAsLook(a),
		);
		if (candidates.length === 0) return [];
		return [
			{
				kind: "attempts" as const,
				post: post.slug,
				beat: beat.index,
				version: beatImageVersionOf(beat),
				...(current === undefined ? {} : { current: shownOf(current) }),
				candidates: candidates.map(shownOf),
			},
		];
	});
};

/** The version of the looks offered for `post`'s opening: a pick made on others is refused. */
export const lookVersionOf = (post: Post, lines: ReadonlyArray<HistoryLine>): string =>
	hashOf(offersOf(lines, openingPrompt(post)).map((offer) => offer.id)).slice(0, 16);

/** The post's looks to pick from, once offered and until the user picked one. */
export const lookEntryOf = (
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
): ReadonlyArray<LookEntry> => {
	const offers = looksWaiting(post, lines);
	if (offers.length === 0) return [];
	return [
		{
			kind: "look",
			post: post.slug,
			version: lookVersionOf(post, lines),
			offers: offers.map((offer) => ({
				id: offer.id,
				world: offer.world ?? "",
				...(offer.usd === undefined ? {} : { usd: offer.usd }),
			})),
		},
	];
};

/** The characters' and worlds' pictures the approval would let go out with the beats. */
const picturesToShow = Effect.fn("inbox.pictures")(function* (
	ctx: Context,
	post: Post,
): Effect.fn.Return<ReadonlyArray<PictureSet>, ShortsError> {
	const named = new Set((post.beats?.items ?? []).flatMap((b) => b.characters ?? []));
	const characters = yield* Effect.forEach([...named], (name) =>
		Effect.map(picturesOf(ctx, name), (pictures) => ({
			kind: "character" as const,
			name,
			pictures: pictures.map((picture) => picture.hash),
		})),
	);
	const worlds = yield* worldsOfPost(ctx, post);
	return [
		...characters,
		...[...worlds].map(([name, world]) => ({
			kind: "world" as const,
			name,
			pictures: world.pictures.map((picture) => picture.hash),
		})),
	];
});

/**
 * The script's text as the page shows it, and why it can't be approved: an approval counts for the
 * text that was saved, so one edited in the file since would be approved unseen. A file that can't
 * be read is said the same way, and never hides what else the post waits for.
 */
export const scriptToShow = (
	ctx: Context,
	post: Post,
	script: NonNullable<Post["script"]>,
): Effect.Effect<{ readonly text: string; readonly problem?: string }> =>
	readText(join(postDir(ctx, post.slug), script.file), "Save it again with script set.").pipe(
		Effect.map((text) =>
			hashOf(text) === script.hash
				? { text }
				: {
						text,
						problem: `${script.file} was changed since the script was saved. Ask your agent to save it again, then approve it.`,
					},
		),
		Effect.catch(() =>
			Effect.succeed({
				text: "",
				problem: `${script.file} can't be read. Ask your agent to save the script again, then approve it.`,
			}),
		),
	);

const scriptEntryOf = Effect.fn("inbox.script")(function* (
	ctx: Context,
	post: Post,
	script: NonNullable<Post["script"]>,
) {
	const { text, problem: textProblem } = yield* scriptToShow(ctx, post, script);
	const pictures = yield* Effect.result(picturesToShow(ctx, post));
	const shown = pictures._tag === "Success" ? pictures.success : [];
	const unpictured = shown.find((set) => set.kind === "character" && set.pictures.length === 0);
	const picturesProblem =
		pictures._tag === "Failure"
			? pictures.failure.message
			: unpictured === undefined
				? undefined
				: `${unpictured.name} has no reference pictures yet: add some with character add.`;
	const problem = textProblem ?? picturesProblem;
	return {
		kind: "script" as const,
		post: post.slug,
		version: yield* scriptVersionOf(ctx, post),
		text,
		...(script.hook === undefined ? {} : { hook: script.hook }),
		beats: (post.beats?.items ?? []).map((b) => {
			const world = worldNameOf(post, b);
			return {
				beat: b.index,
				...(b.prompt === undefined ? {} : { prompt: b.prompt }),
				...(world === undefined ? {} : { world }),
				characters: b.characters ?? [],
			};
		}),
		pictures: shown,
		...(problem === undefined ? {} : { problem }),
	} satisfies ScriptEntry;
});

/** What a post has for the user to decide. */
export interface PostDecisions {
	/** What waits on them, in the order the day goes: script, attempts, draft, slides. */
	readonly entries: ReadonlyArray<InboxEntry>;
	/** Its script to approve again, when they may but nothing waits for it. */
	readonly again?: ScriptEntry;
}

/**
 * The script waiting for the user among the entries, or apart from them when it was approved and
 * nothing waits for its approval again.
 */
const scriptOf = Effect.fn("inbox.scriptOf")(function* (
	ctx: Context,
	post: Post,
): Effect.fn.Return<
	{ readonly waiting: ReadonlyArray<ScriptEntry>; readonly again?: ScriptEntry },
	ShortsError
> {
	const { script } = post;
	if (script === undefined) return { waiting: [] };
	if (!isScriptApproved(post)) return { waiting: [yield* scriptEntryOf(ctx, post, script)] };
	const approval = yield* approvalAgainOf(ctx, post);
	if (approval === undefined) return { waiting: [] };
	const entry: ScriptEntry = {
		...(yield* scriptEntryOf(ctx, post, script)),
		again: approval.again,
	};
	return approval.waits ? { waiting: [entry] } : { waiting: [], again: entry };
});

/** Everything `post` has for the user to decide. `ctx` is the post's own (`contextForPage`). */
export const decisionsOf = Effect.fn("inbox.decisionsOf")(function* (
	ctx: Context,
	post: Post,
): Effect.fn.Return<PostDecisions, ShortsError, AttemptHistory> {
	if (post.archivedAt !== undefined) return { entries: [] };
	const lines = yield* readHistory(ctx, post.slug);
	const { waiting: script, again } = yield* scriptOf(ctx, post);
	const draft: ReadonlyArray<DraftEntry> =
		post.draft !== undefined && stageOf(post) === "draft"
			? [
					{
						kind: "draft",
						post: post.slug,
						version: post.draft.hash,
						notes: post.waitingNotes?.draft ?? [],
						...draftSoundWarning(post),
					},
				]
			: [];
	const carousels: ReadonlyArray<CarouselEntry> = slidesOf(post)
		.filter((slides) => slides.status === "rendered")
		.map((slides) => ({
			kind: "carousel",
			post: post.slug,
			platform: slides.platform,
			version: slides.render,
			titles: slides.titles,
			notes: (post.waitingNotes?.slides ?? []).filter((n) => n.platform === slides.platform),
		}));
	const title = post.brief?.title;
	const entries: ReadonlyArray<InboxEntry> = [
		...lookEntryOf(post, lines),
		...script,
		...attemptEntriesOf(post, lines),
		...draft,
		...carousels,
	];
	return {
		entries: title === undefined ? entries : entries.map((entry) => ({ ...entry, title })),
		...(again === undefined ? {} : { again }),
	};
});

/** The inbox of the posts `slugs`, each read now; one that can't be read is named, not dropped. */
export const readInbox = (ctx: Context, slugs: ReadonlyArray<string>) =>
	Effect.map(
		Effect.forEach(slugs, (slug) =>
			readPost(ctx, slug).pipe(
				Effect.flatMap((post) =>
					Effect.flatMap(contextForPage(ctx, post.brand, true), (postCtx) =>
						decisionsOf(postCtx, post),
					),
				),
				Effect.result,
				Effect.map((result) => ({ slug, result })),
			),
		),
		(read): Inbox => ({
			entries: read.flatMap(({ result }) =>
				result._tag === "Success" ? result.success.entries : [],
			),
			problems: read.flatMap(({ slug, result }) =>
				result._tag === "Failure"
					? [{ post: slug, message: reportOf(result.failure).message }]
					: [],
			),
		}),
	);
