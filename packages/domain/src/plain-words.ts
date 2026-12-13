// The words a person with no film words reads for story moments, motion and continuity: the one
// place they live. The `numbers.ts` files keep the numbers. Types only from it, so whatever imports this
// table (the review page's view included) brings in no Effect.

import type { Moment, MotionType } from "./manifest/numbers.ts";

export const MOMENT_WORDS: Readonly<Record<Moment, string>> = {
	hook: "opening",
	setup: "setting the scene",
	tension: "building up",
	twist: "surprise",
	vulnerable: "quiet, personal moment",
	payoff: "payoff",
	cta: "closing ask",
};

export const MOTION_WORDS: Readonly<Record<MotionType, string>> = {
	hold: "still",
	"push-slow": "slow zoom in",
	"push-punch": "quick zoom in",
	"pull-back": "zoom out",
	"pan-right": "slide right",
	"pan-left": "slide left",
	"drift-up": "drift up",
	"drift-down": "drift down",
};

/** A beat drawn from the picture of the beat before it. */
export const CONTINUES_WORDS = "carries on from the picture before";

/** A beat set to carry on, drawn without the picture before: another look, or no picture yet. */
export const FRESH_START_WORDS = "starts fresh here";

/** One beat in plain words, as an agent says it and the review page shows it. */
export interface BeatWords {
	readonly moment?: string;
	readonly motion: string;
	readonly continues?: string;
}

/** A beat that shows a video clip: it plays as it is, and never zooms or slides. */
export const CLIP_WORDS = "plays the video";

/**
 * A beat's plain words, from its moment, the motion it moves with, whether it shows a clip
 * instead, and whether it continues.
 */
export const beatWords = (beat: {
	readonly moment?: Moment | undefined;
	readonly motion: MotionType;
	readonly clip?: boolean | undefined;
	readonly continues?: boolean | undefined;
}): BeatWords => ({
	...(beat.moment === undefined ? {} : { moment: MOMENT_WORDS[beat.moment] }),
	motion: beat.clip === true ? CLIP_WORDS : MOTION_WORDS[beat.motion],
	...(beat.continues === true ? { continues: CONTINUES_WORDS } : {}),
});

/**
 * "the opening", "beat 3": how plain words name a beat, numbered as the board and CLI number it.
 * Only the first beat is the opening, however many beats the hook spans.
 */
export const beatCalled = (index: number): string =>
	index === 0 ? "the opening" : `beat ${index}`;
