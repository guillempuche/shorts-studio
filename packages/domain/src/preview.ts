// Where a preview looks and how its pictures are laid out: the frame a time asks for, the beat
// that frame falls in, and the grid of a sheet of beats. Pure, so the use case and the renderer
// agree on every number.

import { FRAME, frameOf } from "@shorts-studio/manifest";
import { PREVIEW } from "./render/numbers.ts";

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
