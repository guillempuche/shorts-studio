// A beat whose image request the provider's safety checker flagged. The image is kept as an
// attempt but doesn't go on the beat; the beat remembers the request so a run doesn't pay for the
// same one again, and next steps name the beat with its fix. Any image that becomes the beat's
// clears it.

import { Schema, Struct } from "effect";
import { Reference } from "./characters.ts";
import type { Beat } from "./post.ts";

export const BeatFlag = Schema.Struct({
	/** The flagged attempt in the post's history.jsonl. */
	attempt: Schema.String,
	/** The beat's prompt it was made from, without the brand's style. */
	prompt: Schema.String,
	seed: Schema.Int,
	/** The reference pictures it was sent with; none when absent. */
	references: Schema.optionalKey(Schema.Array(Reference)),
	/** The input hash of the request, as `image generate` plans it: the same one is skipped. */
	inputHash: Schema.String,
});
export type BeatFlag = typeof BeatFlag.Type;

/** A beat without its recorded flag. */
export const withoutFlag = (beat: Beat): Beat => Struct.omit(beat, ["flagged"]);
