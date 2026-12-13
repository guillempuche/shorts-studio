// What `draft check` finds without drawing anything: captions over their reading limits after
// every edit, beats with nothing to show, captions running across a cut close to their edges, and
// emoji that ASS can't draw. Each is a `Problem`, named by where it is: captions by their words
// and start time, beats by number and start time.

import { type EditedCaption, overLimits } from "./caption-edits.ts";
import { beatWhere, clockTime, type Problem, wordsWhere } from "./problems.ts";
import { CUT_MARGIN_SEC } from "./render/numbers.ts";

/** Where a caption is: its first and last word as the transcript numbers them, and its start. */
export const captionWhere = (caption: EditedCaption): string =>
	wordsWhere(caption.words[0]?.index ?? 0, caption.words.at(-1)?.index ?? 0, caption.start);

/** Every caption over its words or characters limit, by how much. */
export const captionLimitProblems = (captions: ReadonlyArray<EditedCaption>): Array<Problem> =>
	captions.flatMap((caption) =>
		overLimits(caption.words).map((over) => ({ where: captionWhere(caption), ...over })),
	);

/**
 * A beat as far as the checks care: its times, and what it shows. A clip whose working copy is
 * gone shows nothing, image or not: the draft would show the clip, so it can't be rendered.
 */
export interface CheckedBeat {
	readonly index: number;
	readonly start: number;
	readonly end: number;
	readonly picture: "image" | "clip" | "none" | "clip-gone";
}

/** Every beat with nothing to show: neither an image nor a clip, or a clip whose file is gone. */
export const emptyBeatProblems = (beats: ReadonlyArray<CheckedBeat>): Array<Problem> =>
	beats.flatMap((beat) =>
		beat.picture === "none" || beat.picture === "clip-gone"
			? [
					{
						where: beatWhere(beat.index, beat.start),
						what:
							beat.picture === "none"
								? "no image or clip"
								: "its clip's working copy is gone (clip import it again)",
					},
				]
			: [],
	);

const round2 = (seconds: number): number => Math.round(seconds * 100) / 100;

/**
 * Every caption that shows across a cut falling under `CUT_MARGIN_SEC` from its start or end: the
 * picture changes just as its words appear or go. The amount is how close the cut is.
 */
export const cutProblems = (
	captions: ReadonlyArray<EditedCaption>,
	beats: ReadonlyArray<CheckedBeat>,
): Array<Problem> => {
	const cuts = beats.slice(1).map((beat) => beat.start);
	return captions.flatMap((caption) =>
		cuts
			.filter((cut) => caption.start < cut && cut < caption.end)
			.map((cut) => ({ cut, gap: Math.min(cut - caption.start, caption.end - cut) }))
			.filter(({ gap }) => gap < CUT_MARGIN_SEC)
			.map(({ cut, gap }) => ({
				where: captionWhere(caption),
				what: `a cut at ${clockTime(cut)} comes just ${cut - caption.start < caption.end - cut ? "after it appears" : "before it goes"}`,
				amount: round2(gap),
				unit: "s",
			})),
	);
};

/**
 * An emoji, as a font draws it in colour: a character shown as emoji by default, or any
 * pictograph asked to be one (U+FE0F). ©, ® and ™ are pictographs too, but shown as text.
 */
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/gu;

/** Emoji in the captions and the hook, which libass draws as nothing. Only for `render.text: ass`. */
export const assEmojiProblems = (
	captions: ReadonlyArray<EditedCaption>,
	hook: string | undefined,
): Array<Problem> => {
	const found = (text: string) => [...new Set(text.match(EMOJI) ?? [])];
	const problem = (where: string, emoji: ReadonlyArray<string>): Problem => ({
		where,
		what: `${emoji.join(" ")} won't show: ASS can't draw emoji (render.text "takumi" can)`,
		amount: emoji.length,
		unit: "emoji",
	});
	const hookEmoji = found(hook ?? "");
	return [
		...(hookEmoji.length > 0 ? [problem("the hook", hookEmoji)] : []),
		...captions.flatMap((caption) => {
			const emoji = found(caption.text);
			return emoji.length > 0 ? [problem(captionWhere(caption), emoji)] : [];
		}),
	];
};
