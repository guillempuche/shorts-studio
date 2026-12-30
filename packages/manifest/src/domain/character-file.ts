// A character's file in the data folder (character.json): its traits and reference pictures. Every
// context reads it, as it reads world.json, so its schema sits with post.json's.

import { Schema } from "effect";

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
