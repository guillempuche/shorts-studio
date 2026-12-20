// How a world moves and cuts between its beats: the ranges world.json accepts, which images and
// render then read.

import { Schema } from "effect";

// --- A world's look in the draft -----------------------------------------------------------

/** How much faster or slower a world's beats move than their moments: 0.5 is half the speed. */
export const MOTION_SPEED = { minimum: 0.5, maximum: 2 } as const;

/** How a beat is cut into from the beat before it. */
export const Cut = Schema.Literals(["hard", "crossfade", "dip-white"]);

export type Cut = typeof Cut.Type;
