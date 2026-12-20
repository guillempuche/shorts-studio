// A beat's clip when its beats are cut again: which clips carry over, which drop, and which beats
// show another beat's clip. Pure functions of a post, so every context can use them.

import type { Beat } from "../post.ts";
import { frameOf } from "./numbers.ts";

/** Beats whose clip is someone else's video: publishing it is the user's responsibility. */
export const clipsFromOthers = (beats: ReadonlyArray<Beat>): ReadonlyArray<number> =>
	beats.filter((b) => b.clip?.origin === "others").map((b) => b.index);

/** A clip a re-cut couldn't keep, and the beat it was on. */
export interface DroppedClip {
	readonly beat: number;
	readonly file: string;
}

/**
 * Moves each clip onto the new beat that starts on the same frame as its old beat. A clip with no
 * such beat is dropped and named; its working copy stays in `clips/`.
 */
export const carryClips = (
	before: ReadonlyArray<Beat>,
	after: ReadonlyArray<Beat>,
): { readonly items: ReadonlyArray<Beat>; readonly dropped: ReadonlyArray<DroppedClip> } => {
	const clipByStartFrame = new Map(
		before.flatMap((b) => (b.clip === undefined ? [] : [[frameOf(b.start), b.clip] as const])),
	);
	const items = after.map((b) => {
		const clip = clipByStartFrame.get(frameOf(b.start));
		return clip === undefined ? b : { ...b, clip };
	});

	const newStartFrames = new Set(after.map((b) => frameOf(b.start)));
	const dropped = before.flatMap((b) =>
		b.clip === undefined || newStartFrames.has(frameOf(b.start))
			? []
			: [{ beat: b.index, file: b.clip.file }],
	);
	return { items, dropped };
};
