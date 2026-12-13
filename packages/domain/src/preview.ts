// Where a preview looks and how its pictures are laid out: the frame a time asks for, the beat
// that frame falls in, and the grid of a sheet of beats. Pure, so the use case and the renderer
// agree on every number.

import { FRAME, frameOf } from "./manifest/numbers.ts";
import { PREVIEW } from "./render/numbers.ts";

/** How `--at` can be written. */
export const AT_FORMS = "seconds (12.3), minutes and seconds (0:12.3) or a frame (370f)";

const SECONDS = /^(\d+(?:\.\d+)?)$/;
const CLOCK = /^(\d+):([0-5]?\d(?:\.\d+)?)$/;
const FRAME_NUMBER = /^(\d+)f$/;

/** The frame `text` names, or undefined when it isn't one of the accepted forms. */
const parseAt = (text: string): number | undefined => {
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
const secondsOf = (frame: number): string =>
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

/** The beat on frame `frame`: the one whose frames, counted as the draft counts them, hold it. */
export const beatAtFrame = <B extends { readonly start: number; readonly end: number }>(
	beats: ReadonlyArray<B>,
	frame: number,
): B | undefined =>
	beats.find((beat) => frameOf(beat.start) <= frame && frame < frameOf(beat.end)) ?? beats.at(-1);

/** A beat's middle frame: what its sheet cell shows. */
export const middleFrame = (beat: { readonly start: number; readonly end: number }): number => {
	const first = frameOf(beat.start);
	return first + Math.floor((Math.max(1, frameOf(beat.end) - first) - 1) / 2);
};

/** A sheet's grid: columns and rows, and each cell's picture size (9:16), within both caps. */
export interface SheetGrid {
	readonly columns: number;
	readonly rows: number;
	readonly cell: { readonly width: number; readonly height: number };
	/** The whole sheet, labels and gaps included. */
	readonly size: { readonly width: number; readonly height: number };
}

const gridOfWidth = (cells: number, width: number): SheetGrid => {
	const { columns: maxColumns, label, gap } = PREVIEW.sheet;
	const columns = Math.min(cells, maxColumns);
	const rows = Math.ceil(cells / columns);
	const height = Math.round((width * FRAME.height) / FRAME.width);
	return {
		columns,
		rows,
		cell: { width, height },
		size: {
			width: columns * width + (columns - 1) * gap,
			height: rows * (height + label) + (rows - 1) * gap,
		},
	};
};

/** The largest even cell width whose sheet of `cells` stays within the pixel and side caps. */
export const sheetGrid = (cells: number): SheetGrid => {
	const { maxPixels, maxSide } = PREVIEW.sheet;
	const fits = (grid: SheetGrid) =>
		grid.size.width * grid.size.height <= maxPixels &&
		Math.max(grid.size.width, grid.size.height) <= maxSide;
	let width = PREVIEW.width;
	while (width > 2 && !fits(gridOfWidth(cells, width))) width -= 2;
	return gridOfWidth(cells, width);
};

/** Where cell `i` sits in the sheet: its picture's rectangle; its label is just below. */
export const cellRect = (
	grid: SheetGrid,
	i: number,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } => {
	const { label, gap } = PREVIEW.sheet;
	const column = i % grid.columns;
	const row = Math.floor(i / grid.columns);
	return {
		x: column * (grid.cell.width + gap),
		y: row * (grid.cell.height + label + gap),
		...grid.cell,
	};
};

/** `items` in sheets of at most `PREVIEW.sheet.cells`. */
export const sheetsOf = <A>(items: ReadonlyArray<A>): ReadonlyArray<ReadonlyArray<A>> => {
	const size = PREVIEW.sheet.cells;
	return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
		items.slice(i * size, i * size + size),
	);
};
