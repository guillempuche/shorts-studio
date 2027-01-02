// The part of render/numbers's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/render/numbers.ts.

import { Schema } from "effect";
import { Glow, Grade, Grain } from "./looks.ts";

/**
 * How a beat's frames are finished: its world's grade, grain and glow. Absent when there's none,
 * and never `neutral`, which draws nothing.
 */
export const Finish = Schema.Struct({
	grade: Schema.optionalKey(Grade),
	grain: Schema.optionalKey(Grain),
	glow: Schema.optionalKey(Glow),
});

export type Finish = typeof Finish.Type;

// --- Clips -----------------------------------------------------------------------------------

/** What a clip beat does with the clip's own sound: leave it out, or play it under the audio. */
export const ClipSound = Schema.Literals(["mute", "under"]);

export type ClipSound = typeof ClipSound.Type;

export const unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/**
 * Where a clip's, a photo's or a slide's crop sits, like a motion's view: 0 at the left or top
 * edge, 0.5 centred, 1 at the right or bottom.
 */
export const Focus = Schema.Struct({ x: unit, y: unit });

export type Focus = typeof Focus.Type;

export const CENTRE: Focus = { x: 0.5, y: 0.5 };
