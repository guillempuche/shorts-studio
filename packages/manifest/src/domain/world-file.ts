// A world's file in the data folder (world.json): its style, scenes, motion and draft hints. Every
// context reads it, as it reads post.json, so its schema sits with post.json's.

import { setting } from "@shorts-studio/kernel";
import { Result, Schema } from "effect";
import { Glow, Grade, Grain } from "./looks.ts";
import { Cut, MOTION_SPEED } from "./world-motion.ts";

/** The most test scenes a world keeps, so sampling a few worlds stays cheap. */
export const MAX_SCENES_PER_WORLD = 3;

export const Phrase = Schema.String.check(Schema.isNonEmpty({ message: "can't be empty" }));

/** How a world's beats look in the draft. Every hint is optional; none renders as before. */
export const DraftHints = Schema.Struct({
	motionSpeed: setting(
		Schema.Finite.check(Schema.isBetween(MOTION_SPEED)),
		`How fast its beats move, times their moment's speed: ${MOTION_SPEED.minimum} to ${MOTION_SPEED.maximum}, e.g. 0.6 for a dream.`,
	),
	grade: setting(Grade, "Its colour grade."),
	grain: setting(Grain, "Film grain over its beats."),
	glow: setting(Glow, "A soft glow over its beats' highlights."),
	cut: setting(
		Cut,
		"How each of its beats is cut into from the beat before: hard, crossfade or dip-white.",
	),
}).annotate({ description: "How the world's beats move, look and cut in the draft." });

export type DraftHints = typeof DraftHints.Type;

/** `worlds/<name>.json`. The pictures aren't listed: they are the files in `worlds/<name>/`. */
export const World = Schema.Struct({
	$schema: setting(
		Schema.String,
		"Where the JSON Schema for this file is, so an editor can complete and check it.",
	),
	style: Phrase.annotate({
		description:
			'Added to every image prompt in this world, before the brand\'s own style, e.g. "soft morning light, pastel colours".',
	}),
	avoid: setting(
		Schema.Array(Phrase),
		'What images in this world must not show, e.g. ["text", "logos"]: sent as the negative prompt where the model takes one, else added as "no …".',
	),
	model: setting(
		Schema.String,
		"The image model beats in this world use when a run names none. Unset: image.model in config.json.",
	),
	scenes: setting(
		Schema.Array(Phrase).check(
			Schema.isNonEmpty({ message: "lists at least one scene" }),
			Schema.isMaxLength(MAX_SCENES_PER_WORLD, {
				message: `lists at most ${MAX_SCENES_PER_WORLD} scenes`,
			}),
		),
		`1 to ${MAX_SCENES_PER_WORLD} test scenes: the prompts world sample draws in this world.`,
	),
	draft: setting(
		DraftHints,
		"How its beats move, look and cut in the draft. Changing it makes drafts in this world out of date, never their images.",
	),
}).annotate({ description: "A world: a named look for a post's pictures." });

export type World = typeof World.Type;

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * A world's file as text, without the byte order mark some Windows editors start it with (the
 * decoder drops it). Bytes that aren't UTF-8 fail: read loosely, "café" would become "caf�" in
 * every prompt, and nobody would be told.
 */
export const worldTextOf = (bytes: Uint8Array): Result.Result<string, string> =>
	Result.try({
		try: () => utf8.decode(bytes),
		catch: () => "it isn't saved as UTF-8, so its characters can't be trusted",
	});

/** A hand-edited file is read strictly, so a misspelt key is named instead of ignored. */
export const decodeWorld = Schema.decodeUnknownResult(World, {
	errors: "all",
	onExcessProperty: "error",
});
