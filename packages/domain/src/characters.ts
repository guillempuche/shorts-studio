// Characters: a person, mascot or product that should look the same in every beat. Each has a few
// reference pictures in the data folder's `characters/<name>/`; a beat names the characters it
// shows, and an image model that takes references gets their pictures with the beat's request.
//
// Worlds keep reference pictures the same way (world.ts), so a reference names either.
//
// What a post sends is what the user approved: `script approve` records each named character's
// picture hashes, and a run sends exactly those, so a picture added later changes nothing until
// the user approves again.

import { Schema } from "effect";

/** A character's name, which is also its folder's: lowercase letters, digits and dashes. */
export const CharacterName = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/u));

/** The most reference pictures a character keeps: a front view and a few angles. */
export const MAX_PICTURES_PER_CHARACTER = 4;

/**
 * The longest side a reference picture is kept at. Enough for a face to be recognised, and small
 * enough that several fit in one request sent inline.
 */
export const REFERENCE_LONG_SIDE = 1536;

/** The longest a character's traits may be: a sentence or two, repeated in every prompt. */
export const MAX_TRAITS_CHARS = 300;

/**
 * `characters/<name>/character.json`: what never changes about the character, which every beat
 * that names it repeats in its prompt. Model makers advise restating it, as pictures alone drift.
 */
export const CharacterFile = Schema.Struct({
	$schema: Schema.optionalKey(
		Schema.String.annotate({
			description:
				"Where the JSON Schema for this file is, so an editor can complete and check it.",
		}),
	),
	traits: Schema.String.check(
		Schema.isNonEmpty({ message: "can't be empty" }),
		Schema.isMaxLength(MAX_TRAITS_CHARS, {
			message: `is at most ${MAX_TRAITS_CHARS} characters: a sentence or two`,
		}),
	).annotate({
		description:
			'What never changes about the character, repeated in every prompt that names it, e.g. "woman in her 60s, short grey hair, green raincoat".',
	}),
}).annotate({ description: "A character's traits, beside its reference pictures." });
export type CharacterFile = typeof CharacterFile.Type;

/** A hand-edited file is read strictly, so a misspelt key is named instead of ignored. */
export const decodeCharacterFile = Schema.decodeUnknownResult(
	Schema.fromJsonString(CharacterFile),
	{ errors: "all", onExcessProperty: "error" },
);

/** The most bytes of pictures one request carries inline, before base64. */
export const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;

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

/** Whose picture a reference is: a character's, a world's or a beat's, tagged so they never clash. */
export const ownerOf = (reference: Reference): string =>
	"character" in reference
		? `character:${reference.character}`
		: "world" in reference
			? `world:${reference.world}`
			: `beat:${reference.beat}`;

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

/** Whether two lists of references name the same pictures; absent counts as none. */
export const sameReferences = (
	a: ReadonlyArray<Reference> | undefined,
	b: ReadonlyArray<Reference> | undefined,
): boolean => {
	const left = a ?? [];
	const right = b ?? [];
	return (
		left.length === right.length &&
		left.every((ref, i) => {
			const other = right[i];
			return other !== undefined && ownerOf(ref) === ownerOf(other) && ref.hash === other.hash;
		})
	);
};

/**
 * The name `text` most likely meant as a character's: accents dropped, anything else between
 * letters and digits turned into one dash, lowercase. Empty when nothing usable is left.
 */
export const characterNameOf = (text: string): string =>
	text
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
