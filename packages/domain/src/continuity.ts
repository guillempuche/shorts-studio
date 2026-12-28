// Continuity between beats: a beat that continues sends the image of the beat before as one more
// reference picture. The user approves the link (`continues`), not the picture, so a new image on
// the earlier beat puts the later one out of date through the references, like any other.

import type { BeatReference, ContinuityStepAside, Reference } from "./manifest/characters.ts";
import { type WorldName, worldNameOf } from "./manifest/world.ts";
import { type Beat, type Post, referencesIn } from "./post.ts";

/**
 * Why a continuing beat can't be sent the image before it, known from the post alone:
 * - `no-image`: the beat before has none yet;
 * - `imported-clip`: the beat before shows the user's own clip, so its image isn't what's on screen;
 * - `imported-image`: the image was imported, and an imported picture reaches a provider only as
 *   an approved picture of a world or a character;
 * - `other-world`: the two beats are in different worlds, so one look doesn't leak into another.
 */
export type ContinuityGap = "no-image" | "imported-clip" | "imported-image" | "other-world";

/** What a continuing beat gets from the beat before: its image, or why not. */
export type Continuity =
	| { readonly reference: BeatReference }
	| { readonly gap: ContinuityGap; readonly from: number };

/** Why a continuing beat goes without the image before it, as the dry run and the board say it. */
export const gapWords = ({ gap, from }: { readonly gap: ContinuityGap; readonly from: number }) => {
	switch (gap) {
		case "no-image":
			return `beat ${from} has no image yet`;
		case "imported-clip":
			return `beat ${from} shows the user's own clip, not its image`;
		case "imported-image":
			return `beat ${from}'s image was imported, and an imported picture reaches a provider only as an approved picture: add it to the world or a character (world add, character add) to send it`;
		case "other-world":
			return `beat ${from} is in another world`;
	}
};

/** Why, in a few words, as the board's tile has room for. */
export const GAP_SHORT_WORDS: Readonly<Record<ContinuityGap, string>> = {
	"no-image": "no image before it yet",
	"imported-clip": "a clip is on screen before it",
	"imported-image": "the image before it was imported",
	"other-world": "the beat before is in another world",
};

/** The beat `beat` continues from, when it continues and isn't the first. */
export const previousBeat = (post: Post, beat: Beat): Beat | undefined =>
	beat.continues === true
		? post.beats?.items.find((other) => other.index === beat.index - 1)
		: undefined;

/**
 * Whether `beat`, which continues from `earlier`, would be sent a new image of it, so that
 * `image generate` plans the two together: they're in the same world, `earlier` shows its own
 * image, and `beat` is free to be made.
 */
export const plannedTogether = (post: Post, earlier: Beat, beat: Beat): boolean =>
	(earlier.clip === undefined || earlier.clip.ai !== undefined) &&
	earlier.clipRequest === undefined &&
	worldNameOf(post, earlier) === worldNameOf(post, beat) &&
	beat.prompt !== undefined &&
	beat.clipRequest === undefined;

/**
 * Whether a new image of `earlier` makes `beat`, which continues from it, be made again: they're
 * planned together, and `beat` doesn't show an image the user brought, which stays until they
 * reroll it.
 */
export const madeAgainAfter = (post: Post, earlier: Beat, beat: Beat): boolean =>
	plannedTogether(post, earlier, beat) && beat.image?.source !== "imported";

/**
 * What `beat`, made in `world`, takes from the beat before; undefined when it doesn't continue. The
 * world defaults to the beat's own, and differs only for a try in another world.
 */
export const continuityOf = (
	post: Post,
	beat: Beat,
	world: WorldName | undefined = worldNameOf(post, beat),
): Continuity | undefined => {
	const previous = previousBeat(post, beat);
	if (previous === undefined) return undefined;
	const from = previous.index;
	const image = previous.image;
	if (image === undefined) return { gap: "no-image", from };
	if (previous.clip !== undefined && previous.clip.ai === undefined) {
		return { gap: "imported-clip", from };
	}
	if (image.source === "imported") return { gap: "imported-image", from };
	if (worldNameOf(post, previous) !== world) return { gap: "other-world", from };
	return { reference: { beat: from, hash: image.hash } };
};

/**
 * The pictures `beat` sends, or was sent, made in `world`: the approved ones (its characters',
 * then its world's), then the image of the beat before when it continues and that image could be
 * sent. `stepAside` is the reason recorded on what was made when the run left that image out for
 * the model's sake: it stays out, so a later model never makes the image out of date.
 */
export const referencesFor = (
	post: Post,
	beat: Beat,
	world: WorldName | undefined = worldNameOf(post, beat),
	stepAside: ContinuityStepAside | undefined = undefined,
): ReadonlyArray<Reference> => {
	const approved = referencesIn(post, beat, world);
	const continuity = continuityOf(post, beat, world);
	return continuity !== undefined && "reference" in continuity && stepAside === undefined
		? [...approved, continuity.reference]
		: approved;
};
