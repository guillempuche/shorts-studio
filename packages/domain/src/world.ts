// Worlds: a named look for a post's pictures, apart from its brand. A world is a file in the data
// folder's `worlds/<name>.json`, with its reference pictures in `worlds/<name>/`; a beat uses its
// own world, else its post's, and the post's is fixed when it's created.

import { Schema } from "effect";

import { Cut, MOTION_SPEED } from "./images/numbers.ts";
import { Glow, Grade, Grain } from "./manifest/looks.ts";

/** The most reference pictures a world keeps; they go with every beat in it. */
export const MAX_PICTURES_PER_WORLD = 4;

/** The most test scenes a world keeps, so sampling a few worlds stays cheap. */
export const MAX_SCENES_PER_WORLD = 3;

const Phrase = Schema.String.check(Schema.isNonEmpty({ message: "can't be empty" }));

const optional = <S extends Schema.Top>(schema: S, description: string) =>
	Schema.optionalKey(schema.annotate({ description }));

/** How a world's beats look in the draft. Every hint is optional; none renders as before. */
export const DraftHints = Schema.Struct({
	motionSpeed: optional(
		Schema.Finite.check(Schema.isBetween(MOTION_SPEED)),
		`How fast its beats move, times their moment's speed: ${MOTION_SPEED.minimum} to ${MOTION_SPEED.maximum}, e.g. 0.6 for a dream.`,
	),
	grade: optional(Grade, "Its colour grade."),
	grain: optional(Grain, "Film grain over its beats."),
	glow: optional(Glow, "A soft glow over its beats' highlights."),
	cut: optional(
		Cut,
		"How each of its beats is cut into from the beat before: hard, crossfade or dip-white.",
	),
}).annotate({ description: "How the world's beats move, look and cut in the draft." });
export type DraftHints = typeof DraftHints.Type;

/** `worlds/<name>.json`. The pictures aren't listed: they are the files in `worlds/<name>/`. */
export const World = Schema.Struct({
	$schema: optional(
		Schema.String,
		"Where the JSON Schema for this file is, so an editor can complete and check it.",
	),
	style: Phrase.annotate({
		description:
			'Added to every image prompt in this world, before the brand\'s own style, e.g. "soft morning light, pastel colours".',
	}),
	avoid: optional(
		Schema.Array(Phrase),
		'What images in this world must not show, e.g. ["text", "logos"]: sent as the negative prompt where the model takes one, else added as "no …".',
	),
	model: optional(
		Schema.String,
		"The image model beats in this world use when a run names none. Unset: image.model in config.json.",
	),
	scenes: optional(
		Schema.Array(Phrase).check(
			Schema.isNonEmpty({ message: "lists at least one scene" }),
			Schema.isMaxLength(MAX_SCENES_PER_WORLD, {
				message: `lists at most ${MAX_SCENES_PER_WORLD} scenes`,
			}),
		),
		`1 to ${MAX_SCENES_PER_WORLD} test scenes: the prompts world sample draws in this world.`,
	),
	draft: optional(
		DraftHints,
		"How its beats move, look and cut in the draft. Changing it makes drafts in this world out of date, never their images.",
	),
}).annotate({ description: "A world: a named look for a post's pictures." });
export type World = typeof World.Type;

/** A hand-edited file is read strictly, so a misspelt key is named instead of ignored. */
export const decodeWorld = Schema.decodeUnknownResult(World, {
	errors: "all",
	onExcessProperty: "error",
});

/** The phrases a world asks images to leave out, as words for a prompt: "no text, no logos". */
export const avoidPhrase = (avoid: ReadonlyArray<string>): string =>
	avoid.map((item) => `no ${item.trim()}`).join(", ");

/** A world's draft hints, or undefined when it has none: an empty `draft` renders as none. */
export const hintsOfWorld = (world: World): DraftHints | undefined =>
	world.draft === undefined || Object.keys(world.draft).length === 0 ? undefined : world.draft;
