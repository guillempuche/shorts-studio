// The part of characters's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/characters.ts.

import { Schema } from "effect";

/** A character's name, which is also its folder's: lowercase letters, digits and dashes. */
export const CharacterName = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/u));

/** Each named character's picture hashes, as `script approve` recorded them. */
export const ApprovedPictures = Schema.Record(CharacterName, Schema.Array(Schema.String));

export type ApprovedPictures = typeof ApprovedPictures.Type;

/** A character's reference picture an image was, or will be, made from. */
export const CharacterReference = Schema.Struct({ character: CharacterName, hash: Schema.String });

export type CharacterReference = typeof CharacterReference.Type;

/** A world's reference picture: worlds use the same folder layout (world.ts). */
export const WorldReference = Schema.Struct({ world: Schema.String, hash: Schema.String });

export type WorldReference = typeof WorldReference.Type;

/**
 * The image of the beat before, sent to a beat that continues from it. Approved as a link, not a
 * picture: its hash is whatever that beat shows when the request is planned.
 */
export const BeatReference = Schema.Struct({ beat: Schema.Int, hash: Schema.String });

export type BeatReference = typeof BeatReference.Type;

/** One reference picture an image was, or will be, made from: a character's, a world's or a beat's. */
export const Reference = Schema.Union([CharacterReference, WorldReference, BeatReference]);

export type Reference = typeof Reference.Type;

/**
 * Why a continuing beat was made without the image before it, for the model's sake: it takes no
 * pictures, the approved ones fill its limit, or the image would pass the size limit. Recorded
 * with what was made, since only the run knew the model.
 */
export const ContinuityStepAside = Schema.Literals(["model", "limit", "bytes"]);

export type ContinuityStepAside = typeof ContinuityStepAside.Type;

/**
 * `character`'s approved picture hashes, or undefined when the approval doesn't have it. Read as
 * an own key only: a name such as `constructor` would otherwise find the object's prototype.
 */
export const approvedPicturesOf = (
	approved: ApprovedPictures | undefined,
	character: string,
): ReadonlyArray<string> | undefined =>
	approved !== undefined && Object.hasOwn(approved, character) ? approved[character] : undefined;

/**
 * The pictures a beat naming `characters` sends, from what the user approved, in one fixed order
 * (by character, then hash), so the same pictures always hash and send the same way. A character
 * the approval doesn't have sends nothing: the approval check refuses the beat first.
 */
export const referencesOf = (
	characters: ReadonlyArray<string> | undefined,
	approved: ApprovedPictures | undefined,
): ReadonlyArray<CharacterReference> =>
	[...new Set(characters ?? [])]
		.sort()
		.flatMap((character) =>
			[...(approvedPicturesOf(approved, character) ?? [])]
				.sort()
				.map((hash) => ({ character, hash })),
		);
