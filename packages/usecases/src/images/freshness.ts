// Whether a post's images still match its inputs: each beat's seed, what its image was made
// from, and its share of the post's freshness. Part of the Freshness service (manifest/freshness.ts).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { hasTries, inWorldOf, offersOf, openingPrompt } from "@shorts-studio/domain/attempts";
import { sameReferences } from "@shorts-studio/domain/characters";
import { madeAgainAfter, previousBeat, referencesFor } from "@shorts-studio/domain/continuity";
import type { Reference } from "@shorts-studio/domain/manifest/characters";
import { IMAGE_SIZE } from "@shorts-studio/domain/manifest/image-size";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import {
	type Beat,
	isScriptApproved,
	mapBeats,
	type Post,
	withoutPending,
} from "@shorts-studio/domain/post";
import { hashOf } from "@shorts-studio/kernel";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { fitsBeat, legacyImageText, type SentWorld } from "../image-look.ts";
import { SEED_LIMIT, seedOf } from "../manifest/beat-seed.ts";
import type { Freshness, ImageWhy, PickEffects } from "../manifest/freshness.ts";
import type { NamedModel } from "../models.ts";
import { postDir } from "../post-store.ts";
import { worldsInUseOf } from "../worlds.ts";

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
 * The beats after the opening whose image fits now and wouldn't in `after`: its world changed, or
 * the picture it carries on from. A beat that shows a clip isn't drawn, as in `image generate`.
 */
const redrawnIn = (ctx: Context, post: Post, after: Post): ReadonlyArray<number> => {
	const redrawn = new Set<number>();
	const later = [...(after.beats?.items ?? [])]
		.filter((beat) => beat.index !== 0 && beat.clip === undefined)
		.sort((a, b) => a.index - b.index);
	for (const beat of later) {
		if (imageWhy(ctx, post, beat) !== undefined) continue;
		const earlier = previousBeat(after, beat);
		const followsRedrawn =
			earlier !== undefined && redrawn.has(earlier.index) && madeAgainAfter(after, earlier, beat);
		if (followsRedrawn || imageWhy(ctx, after, beat) !== undefined) redrawn.add(beat.index);
	}
	return [...redrawn];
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
		const beats = redrawnIn(ctx, post, after);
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
