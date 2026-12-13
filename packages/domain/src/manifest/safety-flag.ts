// The part of safety-flag's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it stay in safety-flag.ts.

import { Schema, Struct } from "effect";
import type { Beat } from "../post.ts";
import { ContinuityStepAside, Reference } from "./characters.ts";

export const BeatFlag = Schema.Struct({
	/** The flagged attempt in the post's history.jsonl. */
	attempt: Schema.String,
	/** The beat's prompt it was made from, without the brand's style. */
	prompt: Schema.String,
	seed: Schema.Int,
	/** The reference pictures it was sent with; none when absent. */
	references: Schema.optionalKey(Schema.Array(Reference)),
	/** Why the beat before's image wasn't among them, for the model's sake, on a continuing beat. */
	continuity: Schema.optionalKey(ContinuityStepAside),
	/** The input hash of the request, as `image generate` plans it: the same one is skipped. */
	inputHash: Schema.String,
});

export type BeatFlag = typeof BeatFlag.Type;

/** A beat without its recorded flag. */
export const withoutFlag = (beat: Beat): Beat => Struct.omit(beat, ["flagged"]);
