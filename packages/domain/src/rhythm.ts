// Beats for music, cut on its rhythm: every 2, 4 or 8 musical beats, the fewest that make an image
// last long enough (docs/research/sound.md). A beat detector finds the music's beats; this turns
// them into the post's beats. A cut lands on a whole frame at or just before the musical beat,
// never after it: sound that runs ahead of the picture is noticed sooner than sound behind it.

import { FRAME } from "@shorts-studio/manifest";
import type { BeatSpan } from "./beats.ts";
import { BEATS_PER_CUT, DEFAULT_BEAT_LENGTH } from "./story/numbers.ts";

/** The steadiest tempos a detector reports reliably, as seconds between beats (40–240 BPM). */
const PERIOD = { min: 0.25, max: 1.5 } as const;

/** The middle value of `values`. */
const median = (values: ReadonlyArray<number>): number => {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? (sorted[middle] ?? 0)
		: ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/** `seconds` on the frame it falls in, never after it. */
const frameAtOrBefore = (seconds: number): number => Math.floor(seconds * FRAME.fps) / FRAME.fps;

/** The music's tempo, as seconds between beats, or undefined when the beats found aren't steady. */
const periodOf = (times: ReadonlyArray<number>): number | undefined => {
	if (times.length < 4) return undefined;
	const gaps = times.slice(1).map((time, i) => time - (times[i] ?? 0));
	const period = median(gaps);
	return period >= PERIOD.min && period <= PERIOD.max ? period : undefined;
};

/**
 * Beats from 0 to the end of music lasting `durationSec`, cut every few of its `times` (a beat
 * detector's, in seconds), or undefined when they don't show a steady tempo. Missed beats don't
 * shift the cuts: they follow a grid at the music's tempo, snapped to a beat found near each.
 */
export const beatsOnRhythm = (
	times: ReadonlyArray<number>,
	durationSec: number,
): ReadonlyArray<BeatSpan> | undefined => {
	const period = periodOf(times);
	const first = times[0];
	if (period === undefined || first === undefined) return undefined;
	const perCut =
		BEATS_PER_CUT.find((n) => n * period >= DEFAULT_BEAT_LENGTH.minSec) ??
		BEATS_PER_CUT.at(-1) ??
		4;
	const step = perCut * period;
	const snapped = (target: number) => {
		const near = times.find((time) => Math.abs(time - target) <= period / 4);
		return frameAtOrBefore(near ?? target);
	};

	const cuts: Array<number> = [];
	// The first cut is a whole number of cuts after the first beat, so the grid keeps its phase.
	for (
		let target = first + Math.ceil((DEFAULT_BEAT_LENGTH.minSec - first) / step) * step;
		target < durationSec;
		target += step
	) {
		cuts.push(snapped(target));
	}
	// The last beat runs to the end; one too short to read joins the beat before it.
	while (cuts.length > 0 && durationSec - (cuts.at(-1) ?? 0) < DEFAULT_BEAT_LENGTH.minSec)
		cuts.pop();

	const edges = [0, ...cuts, durationSec];
	return edges.slice(0, -1).map((start, index) => ({
		index,
		start,
		end: edges[index + 1] ?? durationSec,
		text: "",
	}));
};
