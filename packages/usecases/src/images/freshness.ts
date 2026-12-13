// Whether a post's images still match its inputs: each beat's seed, what its image was made
// from, and its share of the post's freshness. Part of the Freshness service (manifest/freshness.ts).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { hasTries, offersOf } from "@shorts-studio/domain/attempts";
import { sameReferences } from "@shorts-studio/domain/characters";
import { referencesFor } from "@shorts-studio/domain/continuity";
import { IMAGE_SIZE } from "@shorts-studio/domain/images/numbers";
import type { Reference } from "@shorts-studio/domain/manifest/characters";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { hashOf } from "../files.ts";
import { readHistory } from "../history.ts";
import { legacyImageText, type SentWorld } from "../image-look.ts";
import type { Freshness, ImageWhy } from "../manifest/freshness.ts";
import type { NamedModel } from "../models.ts";
import { postDir } from "../post-store.ts";

// 2^31 - 1: seeds stay within a signed 32-bit integer.
export const SEED_LIMIT = 2_147_483_647;

/** A fixed default seed for each beat, so running again without --reroll gives the same image. */
export const defaultSeed = (slug: string, index: number): number =>
	Number.parseInt(hashOf(slug, index).slice(0, 8), 16) % SEED_LIMIT;

/** The seed a beat's image is made with: its own, else its default. */
export const seedOf = (slug: string, beat: Beat): number =>
	beat.seed ?? defaultSeed(slug, beat.index);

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

/** The opening beat's prompt as it reads now: looks offered from another can't be picked. */
export const openingPrompt = (post: Post) =>
	post.beats?.items.find((beat) => beat.index === 0)?.prompt;

/**
 * Images' share of a post's freshness: the beats whose image needs work (a beat with a clip shows
 * the clip, so never these), the worlds the opening beat was offered in, and whether any image was
 * tried beside a beat's own.
 */
export const imagesFreshness = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const images = (post.beats?.items ?? []).flatMap((beat) => {
			const why = beat.clip === undefined ? imageWhy(ctx, post, beat) : undefined;
			if (why === undefined) return [];
			const imported = beat.image?.source === "imported";
			const flagged = flaggedFor(post, beat, why, imported);
			return [{ beat: beat.index, imported, why, ...(flagged ? { flagged: true as const } : {}) }];
		});
		const history = yield* readHistory(ctx, post.slug);
		const share: Pick<Freshness, "images" | "offeredWorlds" | "tried"> = {
			images,
			offeredWorlds: [
				...new Set(offersOf(history, openingPrompt(post)).flatMap((offer) => offer.world ?? [])),
			],
			tried: hasTries(history),
		};
		return share;
	});
