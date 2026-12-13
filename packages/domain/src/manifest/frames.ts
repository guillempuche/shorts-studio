// Frames in a post's draft: the frame a time like 12.5 or 1:02.3 falls on, and how many frames a
// video of a given length has. Shared by the review notes post.json stores and the previews.

import { FRAME, frameOf } from "./numbers.ts";

/** How `--at` can be written. */
export const AT_FORMS = "seconds (12.3), minutes and seconds (0:12.3) or a frame (370f)";

export const SECONDS = /^(\d+(?:\.\d+)?)$/;

export const CLOCK = /^(\d+):([0-5]?\d(?:\.\d+)?)$/;

export const FRAME_NUMBER = /^(\d+)f$/;

/** The frame `text` names, or undefined when it isn't one of the accepted forms. */
export const parseAt = (text: string): number | undefined => {
	const trimmed = text.trim();
	const frame = FRAME_NUMBER.exec(trimmed);
	if (frame) return Number(frame[1]);
	const clock = CLOCK.exec(trimmed);
	const seconds = clock
		? Number(clock[1]) * 60 + Number(clock[2])
		: Number(SECONDS.exec(trimmed)?.[1] ?? Number.NaN);
	// The frame on screen at that time; the small nudge keeps 12.3 s on frame 369, not 368.
	return Number.isFinite(seconds) ? Math.floor(seconds * FRAME.fps + 1e-6) : undefined;
};

/** How many frames a video of `durationSec` has, as the draft counts them. */
export const framesIn = (durationSec: number): number => Math.max(1, frameOf(durationSec));

/** A frame's time, to two decimals cut down, so the last frame of 66 s reads 65.96. */
export const secondsOf = (frame: number): string =>
	(Math.floor((frame * 100) / FRAME.fps) / 100).toFixed(2);

/**
 * The frame `--at` asks for in a video of `durationSec`, or why it can't be shown: not a time,
 * or outside the video.
 */
export const frameAt = (
	text: string,
	durationSec: number,
): { readonly frame: number } | { readonly refused: string } => {
	const frame = parseAt(text);
	const last = framesIn(durationSec) - 1;
	if (frame === undefined) return { refused: `"${text}" isn't a time: use ${AT_FORMS}.` };
	if (frame > last) {
		return {
			refused: `${text} is past the end: the video runs from 0 to ${secondsOf(last)} s (frames 0 to ${last}).`,
		};
	}
	return { frame };
};
