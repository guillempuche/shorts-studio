// The review page's inbox: everything waiting on the user across the posts it serves. A script
// to approve, a draft to review, a beat's image attempts to judge, a carousel to review. Each
// entry carries the version of what it shows, which the page sends back with the user's choice,
// so a choice made on something that changed since is refused (apply.ts).

import { join } from "node:path";
import { attemptsOf, type HistoryLine, offersOf, verdictsOf } from "@shorts-studio/domain/attempts";
import { reportOf, type ShortsError } from "@shorts-studio/domain/errors";
import type { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import { type Beat, isScriptApproved, type Post, stageOf } from "@shorts-studio/domain/post";
import type { DraftNote, SlideWaitingNote } from "@shorts-studio/domain/review-notes";
import { Effect } from "effect";
import { picturesOf } from "../characters.ts";
import type { Context } from "../context.ts";
import { hashOf, readText } from "../files.ts";
import { readHistory } from "../history.ts";
import { approvedVoicesOf } from "../operations/script.ts";
import { postDir, readPost } from "../post-store.ts";
import { worldsOfPost } from "../worlds.ts";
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
}

export interface DraftEntry {
	readonly kind: "draft";
	readonly post: string;
	readonly version: string;
	readonly notes: ReadonlyArray<DraftNote>;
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
 * The version of everything the script's approval covers: the script, its hook, each beat's
 * prompt, world and characters, the characters' and worlds' pictures, and the voices. A change to
 * any of them, by an edit or a picture added since, makes a choice on the old one stale.
 */
export const scriptVersionOf = (ctx: Context, post: Post): Effect.Effect<string> =>
	Effect.map(Effect.result(picturesToShow(ctx, post)), (pictures) =>
		hashOf(
			post.script?.hash,
			post.script?.hook,
			(post.beats?.items ?? []).map((b) => [b.prompt, b.world, b.characters]),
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
	return (post.beats?.items ?? []).flatMap((beat) => {
		// A picked look is the opening's image; offered looks are picked with world pick, never
		// judged as the opening's attempts.
		const current = images.find((a) => a.id === beat.image?.attempt);
		const candidates = images.filter(
			(a) =>
				a.beat === beat.index && a.id !== current?.id && !verdicts.has(a.id) && a.offered !== true,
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

/** The latest look offered in each world, in the order they were offered. */
const latestOffers = (post: Post, lines: ReadonlyArray<HistoryLine>) => {
	const prompt = post.beats?.items.find((beat) => beat.index === 0)?.prompt;
	const byWorld = new Map<string, ReturnType<typeof offersOf>[number]>();
	for (const offer of offersOf(lines, prompt))
		if (offer.world !== undefined) byWorld.set(offer.world, offer);
	return [...byWorld.values()];
};

/** The version of the looks offered for `post`'s opening: a pick made on others is refused. */
export const lookVersionOf = (post: Post, lines: ReadonlyArray<HistoryLine>): string =>
	hashOf(latestOffers(post, lines).map((offer) => offer.id)).slice(0, 16);

/** The post's looks to pick from, once offered and until the user picked one. */
export const lookEntryOf = (
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
): ReadonlyArray<LookEntry> => {
	if (post.lookPicked !== undefined) return [];
	const offers = latestOffers(post, lines);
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

const scriptEntryOf = Effect.fn("inbox.script")(function* (ctx: Context, post: Post) {
	const text = yield* readText(
		join(postDir(ctx, post.slug), "script.md"),
		"Save it again with script set.",
	);
	const pictures = yield* Effect.result(picturesToShow(ctx, post));
	const shown = pictures._tag === "Success" ? pictures.success : [];
	const unpictured = shown.find((set) => set.kind === "character" && set.pictures.length === 0);
	const problem =
		pictures._tag === "Failure"
			? pictures.failure.message
			: unpictured === undefined
				? undefined
				: `${unpictured.name} has no reference pictures yet: add some with character add.`;
	return {
		kind: "script" as const,
		post: post.slug,
		version: yield* scriptVersionOf(ctx, post),
		text,
		...(post.script?.hook === undefined ? {} : { hook: post.script.hook }),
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

/** Everything `post` waits on the user for, in the order the day goes: script, attempts, draft, slides. */
export const entriesOf = Effect.fn("inbox.entriesOf")(function* (ctx: Context, post: Post) {
	if (post.archivedAt !== undefined) return [];
	const lines = yield* readHistory(ctx, post.slug);
	const script =
		post.script !== undefined && !isScriptApproved(post) ? [yield* scriptEntryOf(ctx, post)] : [];
	const draft: ReadonlyArray<DraftEntry> =
		post.draft !== undefined && stageOf(post) === "draft"
			? [
					{
						kind: "draft",
						post: post.slug,
						version: post.draft.hash,
						notes: post.waitingNotes?.draft ?? [],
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
	return title === undefined ? entries : entries.map((entry) => ({ ...entry, title }));
});

/** The inbox of the posts `slugs`, each read now; one that can't be read is named, not dropped. */
export const readInbox = (ctx: Context, slugs: ReadonlyArray<string>) =>
	Effect.map(
		Effect.forEach(slugs, (slug) =>
			readPost(ctx, slug).pipe(
				Effect.flatMap((post) => entriesOf(ctx, post)),
				Effect.result,
				Effect.map((result) => ({ slug, result })),
			),
		),
		(read): Inbox => ({
			entries: read.flatMap(({ result }) => (result._tag === "Success" ? result.success : [])),
			problems: read.flatMap(({ slug, result }) =>
				result._tag === "Failure"
					? [{ post: slug, message: reportOf(result.failure).message }]
					: [],
			),
		}),
	);
