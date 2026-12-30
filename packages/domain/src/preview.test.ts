import { frameAt } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import { beatAtFrame, cellRect, middleFrame, sheetGrid } from "./preview.ts";
import { PREVIEW } from "./render/numbers.ts";

describe("frameAt", () => {
	it("should give the frame on screen at a time, in each accepted form", () => {
		// GIVEN a 66 s video
		// WHEN a time is given as seconds, minutes and seconds, or a frame
		// THEN each names the frame shown then
		expect(frameAt("12.3", 66)).toEqual({ frame: 369 });
		expect(frameAt("0:12.3", 66)).toEqual({ frame: 369 });
		expect(frameAt("369f", 66)).toEqual({ frame: 369 });
		// AND a time between two frames is the earlier one, still on screen
		expect(frameAt("12.32", 66)).toEqual({ frame: 369 });
	});

	it("should take the last frame and refuse the end, naming the last time shown", () => {
		// GIVEN a 66 s video: frames 0 to 1979
		// WHEN asked for 65.99 s, then 66 s and 90 s
		// THEN 65.99 is the last frame
		expect(frameAt("65.99", 66)).toEqual({ frame: 1979 });
		// AND the others are refused, naming 0 to 65.96 s
		for (const at of ["66", "90"]) {
			expect(frameAt(at, 66)).toEqual({
				refused: `${at} is past the end: the video runs from 0 to 65.96 s (frames 0 to 1979).`,
			});
		}
	});

	it("should refuse what isn't a time", () => {
		// GIVEN inputs that Number() would read as numbers, or not at all
		// WHEN each is asked for
		// THEN each is refused
		for (const at of ["", " ", "1e3", "Infinity", "12,3", "-1", "0:75", "abc"]) {
			expect(frameAt(at, 66)).toHaveProperty("refused");
		}
	});
});

describe("beatAtFrame and middleFrame", () => {
	const beats = [
		{ start: 0, end: 2 },
		{ start: 2, end: 4.5 },
	];

	it("should find the beat a frame falls in, counting frames as the draft does", () => {
		// GIVEN beats of 0–2 s and 2–4.5 s
		// WHEN asked for the last frame of the first and the first of the second
		// THEN each belongs to its own beat
		expect(beatAtFrame(beats, 59)).toBe(beats[0]);
		expect(beatAtFrame(beats, 60)).toBe(beats[1]);
	});

	it("should take a beat's middle frame", () => {
		// GIVEN a beat of frames 60–134
		// WHEN its middle is asked for
		// THEN it's frame 97
		expect(middleFrame(beats[1] as (typeof beats)[number])).toBe(97);
	});
});

describe("sheetGrid", () => {
	it("should keep a full sheet within the pixel and side caps, in 6 by 2 cells of 9:16", () => {
		// GIVEN a full sheet
		// WHEN its grid is worked out
		const grid = sheetGrid(PREVIEW.sheet.cells);

		// THEN it has 6 columns and 2 rows
		expect([grid.columns, grid.rows]).toEqual([6, 2]);
		// AND it stays within both caps
		expect(grid.size.width * grid.size.height).toBeLessThanOrEqual(PREVIEW.sheet.maxPixels);
		expect(Math.max(grid.size.width, grid.size.height)).toBeLessThanOrEqual(PREVIEW.sheet.maxSide);
		// AND its cells are 9:16 and over 200 px wide, so captions stay readable
		expect(grid.cell.width).toBeGreaterThan(200);
		expect(Math.abs(grid.cell.height / grid.cell.width - 16 / 9)).toBeLessThan(0.01);
	});

	it("should give a single beat one cell no wider than a preview", () => {
		// GIVEN one beat
		// WHEN its grid is worked out
		const grid = sheetGrid(1);

		// THEN it's one cell at most the preview width
		expect([grid.columns, grid.rows]).toEqual([1, 1]);
		expect(grid.cell.width).toBeLessThanOrEqual(PREVIEW.width);
	});

	it("should place the cells left to right, then the next row below the labels", () => {
		// GIVEN a full sheet's grid
		const grid = sheetGrid(PREVIEW.sheet.cells);

		// WHEN the 7th cell is placed
		const rect = cellRect(grid, 6);

		// THEN it starts the second row
		expect(rect.x).toBe(0);
		expect(rect.y).toBe(grid.cell.height + PREVIEW.sheet.label + PREVIEW.sheet.gap);
	});
});
