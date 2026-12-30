// Story direction: how long beats hold, how each moment moves, how fast a voice speaks and how
// captions and the hook read. Evidence for every number, and how strong it is, is in
// docs/research/; how an agent picks moments is in the story-direction skill.

import { type Moment, MotionType } from "@shorts-studio/manifest";
import { Schema } from "effect";

// --- Pacing (docs/research/pacing.md) -------------------------------------------------------

export interface LengthRange {
	readonly minSec: number;
	readonly maxSec: number;
}

/**
 * Beat length per moment. Short in the hook, long in setup and vulnerable moments, shorter
 * through tension (the climax of film pacing), a long hold for the payoff and the CTA.
 */
export const BEAT_LENGTH: Readonly<Record<Moment, LengthRange>> = {
	hook: { minSec: 0.8, maxSec: 1.5 },
	setup: { minSec: 2.5, maxSec: 4 },
	tension: { minSec: 0.8, maxSec: 2 },
	twist: { minSec: 1.5, maxSec: 4 },
	vulnerable: { minSec: 4, maxSec: 6 },
	payoff: { minSec: 2, maxSec: 3 },
	cta: { minSec: 2, maxSec: 6 },
};

/** Beats with no moment yet: the phrase length `beat plan` cuts to. */
export const DEFAULT_BEAT_LENGTH: LengthRange = { minSec: 1.5, maxSec: 3 };

// --- Motion (docs/research/motion.md) ------------------------------------------------------

export const Motion = Schema.Struct({
	type: MotionType,
	/** Zoom or travel speed, percent of the frame per second (calm 1–2.5, neutral 3–4). */
	ratePctPerSec: Schema.Finite,
	/** A world's motion speed, times the rate and travel; absent for 1, so older drafts keep theirs. */
	speed: Schema.optionalKey(Schema.Finite),
});

export type Motion = typeof Motion.Type;

/** Motion per moment; a beat's own `motion` replaces the type, keeping the moment's rate. */
export const MOTION_BY_MOMENT: Readonly<Record<Moment, Motion>> = {
	hook: { type: "push-punch", ratePctPerSec: 0 },
	setup: { type: "push-slow", ratePctPerSec: 2.5 },
	tension: { type: "push-slow", ratePctPerSec: 4 },
	twist: { type: "push-punch", ratePctPerSec: 0 },
	vulnerable: { type: "push-slow", ratePctPerSec: 1 },
	payoff: { type: "pull-back", ratePctPerSec: 3 },
	cta: { type: "drift-up", ratePctPerSec: 3 },
};

export const DEFAULT_MOTION: Motion = { type: "push-slow", ratePctPerSec: 2.5 };

/**
 * A beat's motion: its moment's, or the default without one. An override keeps that rate, except
 * a punch-in's 0 (its zoom is fixed), which would leave the new type still: it takes the default's.
 * A world's `speed` is kept with it, except 1, which moves as no speed does.
 */
export const motionOf = (
	moment: Moment | undefined,
	override: MotionType | undefined,
	speed: number | undefined = undefined,
): Motion => {
	const base = moment === undefined ? DEFAULT_MOTION : MOTION_BY_MOMENT[moment];
	const motion =
		override === undefined
			? base
			: {
					type: override,
					ratePctPerSec: base.ratePctPerSec > 0 ? base.ratePctPerSec : DEFAULT_MOTION.ratePctPerSec,
				};
	return speed === undefined || speed === 1 ? motion : { ...motion, speed };
};

// --- Captions (docs/research/captions.md) --------------------------------------------------

export const CAPTION_LIMITS = {
	maxWords: 4,
	/** Two lines of about 25 characters in a vertical frame. */
	maxChars: 42,
	/** Reading speed cap (Netflix's children's rate, the stricter of the standards). */
	maxCharsPerSec: 17,
	minSec: 0.8,
	maxSec: 1.6,
	/** A pause this long between words ends a caption. */
	pauseSec: 0.3,
} as const;

export const HOOK_LAYOUT = {
	/** Distance from the top to the hook title, below the top interface zone. */
	marginTop: 420,
	fontSize: 96,
	minSec: 2,
	maxSec: 3,
	/** Reading time per word, the BBC rule of thumb. */
	secPerWord: 0.3,
	/**
	 * Time to notice the title before reading it, added to its reading time. An estimate with no
	 * source in docs/research yet; with the 2–3 s clamp it only lengthens hooks of 4–6 words.
	 */
	noticeSec: 1,
	/** A hook short enough to read in its 2–3 seconds, and long enough to say something. */
	minWords: 3,
	maxWords: 7,
} as const;

/** A voice-over's pace: how fast each story moment speaks, against the voice's own pace
 * (`wordsPerMinute`; docs/research/sound.md: faster on hooks, slower on reflective lines).
 */
export const SPEECH = {
	/** Speed against the voice's own; a moment not named here speaks at its own pace. */
	speedByMoment: { hook: 1.1, tension: 1.05, vulnerable: 0.9 } as Partial<Record<Moment, number>>,
	/** The voices' own pace, for guessing a script's length before it's spoken. */
	wordsPerMinute: 160,
	/** The longest pause a script may ask for, in seconds: longer reads as a mistake. */
	maxPauseSec: 3,
} as const;

/** A cut lands every so many musical beats, the fewest that make a beat long enough (docs/research/sound.md). */
export const BEATS_PER_CUT = [2, 4, 8] as const;
