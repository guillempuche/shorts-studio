// Whether a post's outputs still match its own inputs: the record every context's check fills in,
// and the service that puts them together. Each context checks its own outputs (design decision 8
// of the bounded-contexts change).

import type { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";
import type { ShortsError } from "@shorts-studio/kernel";
import { type Effect, Context as Services } from "effect";
import type { Context } from "../context.ts";
import type { UnreadableWorld } from "../worlds.ts";

/** Why a beat's image needs work: none yet, made from another prompt or seed, in flight, or lost. */
export type ImageWhy = "none" | "changed" | "pending" | "file-gone";

/**
 * Why a beat's clip can't be shown: its working copy is gone, the beat outgrew it, or it's an AI
 * clip of an image the beat no longer shows.
 */
export type ClipWhy = "file-gone" | "too-short" | "image-changed";

/** Whether one platform's render still stands. */
export interface CarouselFreshness {
	/** Drawn from the slides as they are now, at its size, and every picture still there. */
	readonly matches: boolean;
	/** The slides would be drawn in another look now: before a review, they render again. */
	readonly lookChanged: boolean;
}

/** A world in use that can't be read, and the beats that use it. */
export interface WorldToFix extends UnreadableWorld {
	readonly beats: ReadonlyArray<number>;
}

export interface Freshness {
	/** For speech only: music is always `none`, since nothing uses its transcript. */
	readonly transcript: "none" | "current" | "other-audio";
	readonly beats: "none" | "current" | "stale";
	/** The beats are a re-cut of their current moments. */
	readonly recut: boolean;
	/** Only the beats whose image needs work; a beat with a clip shows the clip, so never these. */
	readonly images: ReadonlyArray<{
		readonly beat: number;
		readonly imported: boolean;
		readonly why: ImageWhy;
		/** Missing or out of date because its request for the prompt and seed was flagged. */
		readonly flagged?: true;
		/** Paid for, and `image generate` fetches it even while the beat's world can't be read. */
		readonly fetchable?: true;
	}>;
	/** Only the beats whose clip can't be shown as it is. */
	readonly clips: ReadonlyArray<{ readonly beat: number; readonly why: ClipWhy }>;
	/** Beats with an AI clip paid for and not on the beat yet: finishing it costs nothing. */
	readonly clipRequests: ReadonlyArray<number>;
	/**
	 * What `draft render` would do: nothing while `current`; render again when `stale` (the
	 * post's own inputs changed, or the file is gone) or `look` (only the look changed, which
	 * matters only before the user's review).
	 */
	readonly draft: "none" | "current" | "look" | "stale";
	/**
	 * Whether anyone can tell if the draft still matches the post. False when it was rendered with
	 * its worlds' draft hints and one of those worlds can't be read: `draft` says `stale` meanwhile.
	 */
	readonly canJudgeDraft: boolean;
	/** What `capcut export` checks: the draft was rendered from the post's own inputs as they are now. */
	readonly exportMatches: boolean;
	/** Each rendered platform of the carousel; one missing here has nothing rendered. */
	readonly carousel: Readonly<Partial<Record<CarouselPlatform, CarouselFreshness>>>;
	/** The worlds `world offer` drew the opening beat in, for the user to pick a look from. */
	readonly offeredWorlds: ReadonlyArray<string>;
	/** What picking one of those looks changes besides the look. */
	readonly pickEffects: PickEffects;
	/** Some image was tried beside a beat's own (`image generate --try`). */
	readonly tried: boolean;
	/** The worlds in use that can't be read, each with the beats that use it. */
	readonly unreadableWorlds: ReadonlyArray<WorldToFix>;
}

/** What a pick changes in a post besides its look, for the user to hear before they pay or pick. */
export interface PickEffects {
	/** The worlds whose pick undoes the script's approval. */
	readonly unapproves: ReadonlyArray<string>;
	/** The beats, by number, whose picture is made again at a new cost, for the worlds that do it. */
	readonly redraws: ReadonlyArray<{
		readonly worlds: ReadonlyArray<string>;
		readonly beats: ReadonlyArray<number>;
	}>;
	/** The beats after the opening with a world of their own, which keep it. */
	readonly ownWorld: ReadonlyArray<number>;
}

/** A post whose every output is up to date. */
export const UP_TO_DATE: Freshness = {
	transcript: "current",
	beats: "current",
	recut: false,
	images: [],
	clips: [],
	clipRequests: [],
	draft: "current",
	canJudgeDraft: true,
	exportMatches: true,
	carousel: {},
	offeredWorlds: [],
	pickEffects: { unapproves: [], redraws: [], ownWorld: [] },
	tried: false,
	unreadableWorlds: [],
};

/**
 * Every output's freshness, each context checking its own: audio the transcript, story the beats,
 * images the beats' images, render the clips, the draft and the carousel. `app` builds it from
 * their parts, so this file depends on none of them.
 */
export class FreshnessChecks extends Services.Service<
	FreshnessChecks,
	{ readonly of: (ctx: Context, post: Post) => Effect.Effect<Freshness, ShortsError> }
>()("shorts-studio/FreshnessChecks") {}

/** Whether each of `post`'s outputs still matches the post's own inputs. */
export const freshnessOf = (ctx: Context, post: Post) =>
	FreshnessChecks.use((checks) => checks.of(ctx, post));
