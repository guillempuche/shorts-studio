// Whether a post's images still match its inputs: each beat's seed, what its image was made
// from, and its share of the post's freshness. Part of the Freshness service (packages/manifest/src/application/freshness.ts).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { sameReferences } from "@shorts-studio/domain/characters";
import { madeAgainAfter, previousBeat, referencesFor } from "@shorts-studio/domain/continuity";
import { hashOf } from "@shorts-studio/kernel";
import type { Context, Freshness, ImageWhy, PickEffects, Reference } from "@shorts-studio/manifest";
import {
	type Beat,
	hasTries,
	IMAGE_SIZE,
	inWorldOf,
	isScriptApproved,
	mapBeats,
	offersOf,
	openingPrompt,
	type Post,
	postDir,
	readHistory,
	SEED_LIMIT,
	seedOf,
	withoutPending,
	worldNameOf,
	worldsInUseOf,
} from "@shorts-studio/manifest";
import { Effect } from "effect";
import { fitsBeat, legacyImageText, type SentWorld } from "../image-look.ts";
import type { NamedModel } from "../models.ts";

/** The seed a reroll makes a beat's image with. */
export const rerolledSeed = (slug: string, beat: Beat): number =>
	(seedOf(slug, beat) + 1) % SEED_LIMIT;

/**
 * Hashes the model's name, as earlier versions did: hashing anything else would make saved
 * images look out of date, and they would be paid for again. For the same reason, reference
 * pictures join the hash only when there are some, and a world only when there is one. Beats
 * without a prompt are always skipped, so the empty fallback is never sent.
 *
 * The hash names one request, for a try's "made already" and the attempt's record: whether an
 * image still fits its beat is `fitsBeat`'s rule (image-look.ts), which no style counts in.
 */
export const imageInputHash = (
	ctx: Context,
	model: string | Pick<NamedModel, "name" | "negativePrompt">,
	beat: Beat,
	seed: number,
	references: ReadonlyArray<Reference>,
	world?: SentWorld,
) => {
	const named = typeof model === "string" ? { name: model } : model;
	const text = legacyImageText(ctx, beat.prompt ?? "", world, named);
	return hashOf(
		text.prompt,
		named.name,
		seed,
		IMAGE_SIZE,
		...(references.length === 0 ? [] : [references]),
		...(world === undefined ? [] : [world.name, text.negativePrompt ?? ""]),
	);
};

export const imageWhy = (ctx: Context, post: Post, beat: Beat): ImageWhy | undefined => {
	if (beat.pending !== undefined) return "pending";
	const image = beat.image;
	if (image === undefined) return "none";
	if (!existsSync(join(postDir(ctx, post.slug), image.file))) return "file-gone";
	if (image.source === "imported") return undefined;
	const seed = seedOf(post.slug, beat);
	// Older images don't record their prompt, and were made before reference pictures: their hash
	// with today's brand style stands in for it.
	const references = referencesFor(post, beat, worldNameOf(post, beat), image.continuity);
	// A beat moved to another world needs an image made in it, as `image generate` sees it; an
	// image the user picked stays wherever it was made.
	const sameWorld = image.picked === true || image.world === worldNameOf(post, beat);
	const sameInputs =
		image.prompt === undefined
			? references.length === 0 &&
				image.inputHash === imageInputHash(ctx, image.model, beat, seed, [])
			: image.prompt === beat.prompt &&
				image.seed === seed &&
				sameReferences(image.references, references) &&
				sameWorld;
	return sameInputs ? undefined : "changed";
};

/** A saved request sent by `--try` with the beat's next seed, so fetching it needs `--reroll`. */
export const triedRerolled = (slug: string, beat: Beat): boolean =>
	beat.pending?.tried === true && beat.pending.seed !== seedOf(slug, beat);

/**
 * Whether `beat`'s saved request still fits the beat as approved: the same prompt, seed and
 * pictures, whatever model, style or world sent it. One sent before prompts were recorded is
 * judged by its hash with today's style, as earlier versions did.
 */
export const savedRequestFits = (ctx: Context, post: Post, beat: Beat): boolean => {
	const saved = beat.pending;
	if (saved === undefined || beat.prompt === undefined) return false;
	const seed = triedRerolled(post.slug, beat) ? saved.seed : seedOf(post.slug, beat);
	const references = referencesFor(post, beat, worldNameOf(post, beat), saved.continuity);
	return fitsBeat(
		saved,
		beat,
		seed,
		references,
		worldNameOf(post, beat),
		() => saved.inputHash === imageInputHash(ctx, saved.model, beat, seed, references),
	);
};

/** Whether a plain `image generate` only fetches `beat`'s image, which is paid for and fits it. */
const isPaidFor = (ctx: Context, post: Post, beat: Beat): boolean =>
	beat.pending?.tried !== true && savedRequestFits(ctx, post, beat);

/**
 * Whether `beat` takes a new request on its own: no image that fits is there or paid for. An image
 * of the user's own that's gone is imported again instead, and a request the safety checker flagged
 * isn't sent again unchanged. `flaggedFor` doesn't see the model, world or style, so a beat flagged
 * before one of them changed counts as skipped here, though a run sends it.
 */
const needsRequest = (ctx: Context, post: Post, beat: Beat): boolean => {
	if (beat.prompt === undefined || beat.image?.source === "imported") return false;
	const why = imageWhy(ctx, post, withoutPending(beat));
	return why !== undefined && !isPaidFor(ctx, post, beat) && !flaggedFor(post, beat, why, false);
};

/**
 * Those of `beats` a plain `image generate` draws, in order, by the same rule as its plan (`planOf`
 * in operations/image.ts): the ones that show their image, and, before them, any with an AI clip
 * that they carry on from and that needs a new image.
 */
const drawnOf = (ctx: Context, post: Post, beats: ReadonlyArray<Beat>): ReadonlyArray<Beat> => {
	const drawn = new Set(beats.filter((beat) => beat.clip === undefined).map((beat) => beat.index));
	// From the last beat back, so several clips in a row are followed to the first.
	for (const beat of inOrder(beats).toReversed()) {
		const earlier = drawn.has(beat.index) ? previousBeat(post, beat) : undefined;
		if (
			earlier !== undefined &&
			madeAgainAfter(post, earlier, beat) &&
			needsRequest(ctx, post, earlier)
		) {
			drawn.add(earlier.index);
		}
	}
	return inOrder(beats).filter((beat) => drawn.has(beat.index));
};

/**
 * The beats whose image takes a new request, sent with the pictures the user approved: those that
 * need one, and those that carry on from a beat that gets another image.
 */
export const beatsToRequest = (ctx: Context, post: Post): ReadonlyArray<Beat> => {
	const requested: Array<Beat> = [];
	// Beats that get another image, by a new request or by fetching the one paid for.
	const replaced = new Set<number>();
	for (const beat of drawnOf(ctx, post, post.beats?.items ?? [])) {
		if (beat.prompt === undefined) continue;
		if (followsOne(post, beat, replaced) || needsRequest(ctx, post, beat)) {
			requested.push(beat);
			replaced.add(beat.index);
		} else if (isPaidFor(ctx, post, beat)) {
			replaced.add(beat.index);
		}
	}
	return requested;
};

const inOrder = (beats: ReadonlyArray<Beat>): ReadonlyArray<Beat> =>
	beats.toSorted((a, b) => a.index - b.index);

/** Whether `beat` carries on from one of `replaced`, whose new image makes it be made again. */
const followsOne = (post: Post, beat: Beat, replaced: ReadonlySet<number>): boolean => {
	const earlier = previousBeat(post, beat);
	return (
		earlier !== undefined && replaced.has(earlier.index) && madeAgainAfter(post, earlier, beat)
	);
};

/** Whether `beat`'s image still fits the beat made with `seed`, by `savedRequestFits`'s rule. */
export const imageFits = (ctx: Context, post: Post, beat: Beat, seed: number): boolean => {
	const image = beat.image;
	if (image === undefined) return false;
	const references = referencesFor(post, beat, worldNameOf(post, beat), image.continuity);
	return fitsBeat(
		image,
		beat,
		seed,
		references,
		worldNameOf(post, beat),
		() => image.inputHash === imageInputHash(ctx, image.model, beat, seed, references),
	);
};

/**
 * Whether `beat` carries on from another beat, or another from it: `image generate` plans the two
 * together, so naming one may also make the other. Not when the later one shows an image the user
 * brought, which a new image before it leaves alone.
 */
export const inChain = (post: Post, beat: Beat): boolean =>
	(post.beats?.items ?? []).some((later) => {
		const earlier = previousBeat(post, later);
		if (earlier === undefined || !madeAgainAfter(post, earlier, later)) return false;
		return earlier.index === beat.index || later.index === beat.index;
	});

/**
 * Whether a plain `image generate` fetches the beat's saved request without reading its world,
 * since it then sends nothing for the beat.
 */
const fetchableFor = (ctx: Context, post: Post, beat: Beat): boolean => {
	if (beat.pending === undefined || beat.prompt === undefined) return false;

	if (inChain(post, beat)) return false;

	// Nothing is sent while the request still fits the beat, or the beat's own image does. A try's
	// world and model are part of what it is, so a plain run fetches one only beside such an image.
	return (
		(beat.pending.tried !== true && savedRequestFits(ctx, post, beat)) ||
		imageWhy(ctx, post, withoutPending(beat)) === undefined
	);
};

/**
 * The beat's image needs work, and the request for its prompt and seed came back flagged, so
 * running `image generate` unchanged skips it. A request in flight is resumed instead, and a lost
 * imported image is imported again; an image that still fits needs nothing.
 */
export const flaggedFor = (post: Post, beat: Beat, why: ImageWhy, imported: boolean): boolean =>
	why !== "pending" &&
	!(imported && why === "file-gone") &&
	beat.flagged !== undefined &&
	beat.flagged.prompt === beat.prompt &&
	beat.flagged.seed === seedOf(post.slug, beat) &&
	sameReferences(
		beat.flagged.references,
		referencesFor(post, beat, worldNameOf(post, beat), beat.flagged.continuity),
	);

/** A look as `world offer` shows it. One a dry run hasn't drawn yet has no `hash`. */
export interface LookShown {
	readonly world?: string | undefined;
	/** Its picture's. */
	readonly hash?: string | undefined;
}

/** `post` once `look` is picked: moved to its world, with its picture as the opening's image. */
const withLook = (post: Post, world: string, hash = "not drawn yet"): Post =>
	mapBeats(inWorldOf(post, world), (beat) =>
		beat.index === 0
			? // A beat that carries on reads only the picture's hash, and that it wasn't imported.
				{
					...beat,
					image: {
						file: "",
						hash,
						inputHash: "",
						provider: "",
						model: "",
						seed: 0,
						source: "generated",
					},
				}
			: beat,
	);

/**
 * Those of `beats`, as `after` has them, whose image, made or paid for, fits now and wouldn't in
 * `after`: its world or its approved pictures changed, or the picture it carries on from. Only
 * those `image generate` draws then. A beat skipped now as flagged, and sent in `after`, isn't one
 * of them, but the beats that carry on from it are.
 */
export const redrawnIn = (
	ctx: Context,
	post: Post,
	after: Post,
	beats: ReadonlyArray<Beat>,
): ReadonlyArray<number> => {
	const redrawn: Array<number> = [];
	// Beats that get another image only in `after`: those redrawn, and those skipped as flagged now.
	const replaced = new Set<number>();
	const fits = (version: Post, beat: Beat) =>
		imageWhy(ctx, version, withoutPending(beat)) === undefined || isPaidFor(ctx, version, beat);
	for (const beat of drawnOf(ctx, after, beats)) {
		const follows = followsOne(after, beat, replaced);
		if (fits(post, beat)) {
			if (!follows && fits(after, beat)) continue;
			redrawn.push(beat.index);
		} else if (needsRequest(ctx, post, beat) || !(follows || needsRequest(ctx, after, beat))) {
			continue;
		}
		replaced.add(beat.index);
	}
	return redrawn;
};

/**
 * What picking each of `looks` changes in `post`, by the same rules that later take the approval
 * back and make images again. A new world's own pictures aren't counted: they aren't approved yet.
 */
export const pickEffects = (
	ctx: Context,
	post: Post,
	looks: ReadonlyArray<LookShown>,
): PickEffects => {
	const picks = looks.flatMap(({ world, hash }) =>
		world === undefined ? [] : [{ world, after: withLook(post, world, hash) }],
	);
	const redraws = new Map<string, { worlds: Array<string>; beats: ReadonlyArray<number> }>();
	for (const { world, after } of picks) {
		const later = (after.beats?.items ?? []).filter((beat) => beat.index !== 0);
		const beats = redrawnIn(ctx, post, after, later);
		if (beats.length === 0) continue;
		const same = redraws.get(beats.join());
		if (same === undefined) redraws.set(beats.join(), { worlds: [world], beats });
		else same.worlds.push(world);
	}
	return {
		unapproves: isScriptApproved(post)
			? picks.filter(({ after }) => !isScriptApproved(after)).map(({ world }) => world)
			: [],
		redraws: [...redraws.values()],
		ownWorld: (post.beats?.items ?? []).flatMap((beat) =>
			beat.index === 0 || beat.world === undefined ? [] : [beat.index],
		),
	};
};

/**
 * Images' share of a post's freshness: the beats whose image needs work (a beat with a clip shows
 * the clip, so never these), the worlds the opening beat was offered in and what picking one changes, whether any image was
 * tried beside a beat's own, and the worlds in use that can't be read.
 */
export const imagesFreshness = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const images = (post.beats?.items ?? []).flatMap((beat) => {
			const why = beat.clip === undefined ? imageWhy(ctx, post, beat) : undefined;
			if (why === undefined) return [];
			const imported = beat.image?.source === "imported";
			const flagged = flaggedFor(post, beat, why, imported);
			const fetchable = fetchableFor(ctx, post, beat);
			return [
				{
					beat: beat.index,
					imported,
					why,
					...(flagged ? { flagged: true as const } : {}),
					...(fetchable ? { fetchable: true as const } : {}),
				},
			];
		});
		const history = yield* readHistory(ctx, post.slug);
		const [, unreadable] = yield* worldsInUseOf(ctx, post);
		const looks = offersOf(history, openingPrompt(post));
		const share: Pick<
			Freshness,
			"images" | "offeredWorlds" | "pickEffects" | "tried" | "unreadableWorlds"
		> = {
			images,
			offeredWorlds: looks.flatMap((look) => look.world ?? []),
			pickEffects: pickEffects(ctx, post, looks),
			tried: hasTries(history),
			unreadableWorlds: unreadable.map((world) => ({
				...world,
				beats: (post.beats?.items ?? [])
					.filter((beat) => worldNameOf(post, beat) === world.name)
					.map((beat) => beat.index),
			})),
		};
		return share;
	});
