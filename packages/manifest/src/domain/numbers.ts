// The story moments, motion types and frame timing that post.json stores: shared by every
// context that reads a post. Evidence for every number is in docs/research/.

import { Schema } from "effect";

export const Moment = Schema.Literals([
	"hook",
	"setup",
	"tension",
	"twist",
	"vulnerable",
	"payoff",
	"cta",
]);

export type Moment = typeof Moment.Type;

export const MotionType = Schema.Literals([
	"hold",
	"push-slow",
	"push-punch",
	"pull-back",
	"pan-right",
	"pan-left",
	"drift-up",
	"drift-down",
]);

export type MotionType = typeof MotionType.Type;

// --- Frame ---------------------------------------------------------------------------------

/** Every draft and clip: vertical 1080×1920 at 30 frames per second. */
export const FRAME = { width: 1080, height: 1920, fps: 30 } as const;

/**
 * The frame a time falls on: round(t·fps). Beats, captions, highlighted words and the hook all
 * start and end on frames counted this way, whichever renderer draws them.
 */
export const frameOf = (seconds: number): number => Math.round(seconds * FRAME.fps);

/**
 * How many frames a beat gets: round(end·fps) − round(start·fps). Counting from absolute times
 * means rounding errors never add up, so the pictures stay in sync with the audio.
 */
export const framesOf = (beat: { readonly start: number; readonly end: number }): number =>
	Math.max(1, frameOf(beat.end) - frameOf(beat.start));
