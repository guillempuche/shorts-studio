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

/** "the opening", "the opening and beats 2, 3": several beats in plain words. */
export const beatsInWords = (beats: ReadonlyArray<number>): string => {
	const later = beats.filter((beat) => beat !== 0);
	return [
		...(beats.includes(0) ? [beatCalled(0)] : []),
		...(later.length === 0 ? [] : [`beat${later.length === 1 ? "" : "s"} ${later.join(", ")}`]),
	].join(" and ");
};

/**
 * What to do about a look whose file is gone, has a mistake or won't open: a mistake is the agent's
 * to repair once the user says yes. A look is a world in plain words, not the brand's look.
 */
export const lookFixWords = (
	look: {
		readonly why: "gone" | "broken" | "unopenable";
		readonly name: string;
		readonly file: string;
		readonly problem: string;
	},
	usedBy: string,
): string => {
	const called = `the look ${look.name}, on ${usedBy},`;
	switch (look.why) {
		case "gone":
			return `the user puts ${look.file} back: ${called} is gone`;
		case "broken":
			return `${called} has a mistake in it (${look.problem}). This saves nothing: tell the user what's wrong and what it would change, and save only after their yes`;
		case "unopenable":
			return `the user makes ${look.file} readable: ${called} can't be opened`;
	}
};

/** Making a look whose file is gone again; `hasDraft`, whether there's a video made with it. */
export const sameLookWords = (hasDraft: boolean): string =>
	`makes the look again, as the user says it was, never one you invent: post history has how each picture in it was described, with the brand's own look at the end, the image model, and what it was told to leave out if it was sent that, for the user to say yes to. Ask how the look moved and was coloured in the video, which isn't kept there. Pictures already made stay${hasDraft ? ", and so does the video if the look's movement and colours are the same" : ""}; if the look had example pictures and they're gone too, the story needs the user's OK again, and its pictures may be made and paid for again`;

/**
 * Choosing another look instead, with what that costs. `item` is how `beat set` takes each beat;
 * `hasDraft`, whether there's a video to make again.
 */
export const otherLookWords = (usedBy: string, item: string, hasDraft: boolean): string =>
	`once the user chose another look for ${usedBy} (world list), ${item}: the story then needs the user's OK again, and pictures made in the old look are made and paid for again, except ones the user brought. One the user picked stays only if neither look has example pictures and the picture it carries on from stays too${hasDraft ? ". If any picture or its colours change, the video is made again for the user to watch" : ""}`;
