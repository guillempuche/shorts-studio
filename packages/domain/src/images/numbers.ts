// The pictures: the size images are made at, and the looks a world can give its draft
// (grade, grain, glow, cut, motion speed). Evidence is in docs/research/.

import { Schema } from "effect";

/**
 * Images are made about 25% larger than the frame, in multiples of 16, so motion never reaches
 * an edge or needs upscaling past the image (docs/research/motion.md).
 */
export const IMAGE_SIZE = { width: 1344, height: 2400 } as const;

// --- A world's look in the draft -----------------------------------------------------------

/** How much faster or slower a world's beats move than their moments: 0.5 is half the speed. */
export const MOTION_SPEED = { minimum: 0.5, maximum: 2 } as const;

export const Grade = Schema.Literals(["neutral", "warm-film", "cool", "faded", "mono"]);

export type Grade = typeof Grade.Type;

export const Grain = Schema.Literals(["fine", "heavy"]);

export type Grain = typeof Grain.Type;

export const Glow = Schema.Literals(["soft", "strong"]);

export type Glow = typeof Glow.Type;

/** How a beat is cut into from the beat before it. */
export const Cut = Schema.Literals(["hard", "crossfade", "dip-white"]);

export type Cut = typeof Cut.Type;
