// A beat whose image request the provider's safety checker flagged. The image is kept as an
// attempt but doesn't go on the beat; the beat remembers the request so a run doesn't pay for the
// same one again, and next steps name the beat with its fix. Any image that becomes the beat's
// clears it.

import { Struct } from "effect";

import type { Beat } from "./post.ts";

/** A beat without its recorded flag. */
export const withoutFlag = (beat: Beat): Beat => Struct.omit(beat, ["flagged"]);
