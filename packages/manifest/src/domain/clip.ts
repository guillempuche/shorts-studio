// The part of clip's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/clip.ts.

import { Schema } from "effect";
import { ClipSound, Focus } from "./beat-media.ts";
import { Origin } from "./origin.ts";

/** What `clip animate` made a clip from, so a new image of the beat shows it's out of date. */
export const AiClip = Schema.Struct({
	provider: Schema.String,
	model: Schema.String,
	/** The motion prompt it was asked with. */
	prompt: Schema.String,
	/** What the beat's image showed when it was made (`shownImageHash`). */
	image: Schema.String,
	/** Its line in the post's history.jsonl. */
	attempt: Schema.String,
	/** The length the model was asked for, in seconds: what was paid for. */
	askedSec: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
	/** Its image, model, prompt and length: the same again is already made. */
	inputHash: Schema.String,
});

export type AiClip = typeof AiClip.Type;

export const BeatClip = Schema.Struct({
	/** The working copy, relative to the post folder. */
	file: Schema.String,
	/** The working copy's hash. */
	hash: Schema.String,
	/** The original file's hash: with the start, it names the working copy. */
	sourceHash: Schema.String,
	/** The original file's name, for messages. */
	source: Schema.String,
	/** Where in the original the clip starts, in seconds, on a whole frame. */
	from: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
	/** How many frames the working copy has. */
	frames: Schema.Int,
	/** Whether the working copy has sound at all. */
	hasSound: Schema.Boolean,
	focus: Focus,
	sound: ClipSound,
	/** Keep the last frame still for the rest of a beat longer than the clip. */
	hold: Schema.optionalKey(Schema.Boolean),
	origin: Origin,
	/** Made by `clip animate` from the beat's image. A clip imported with origin `ai` has none. */
	ai: Schema.optionalKey(AiClip),
});

export type BeatClip = typeof BeatClip.Type;
