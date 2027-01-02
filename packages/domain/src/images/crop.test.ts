import { CENTRE } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import { leftOutBy, leftOutWords, needsCrop, shownPart } from "./crop.ts";

const LANDSCAPE = { width: 4032, height: 3024 };

describe("needsCrop", () => {
	it.each([
		["a 4:3 photo", LANDSCAPE, true],
		["a square", { width: 1000, height: 1000 }, true],
		["a screenshot taller than 9:16", { width: 1170, height: 2532 }, true],
		["an image as they're generated", { width: 1344, height: 2400 }, false],
		["a 9:16 video frame", { width: 1080, height: 1920 }, false],
	])("should say whether %s is cropped", (_, size, expected) => {
		// GIVEN a picture's size
		// WHEN it's asked whether it has to be cropped
		// THEN only one more than 2% from 9:16 has to
		expect(needsCrop(size)).toBe(expected);
	});
});

describe("leftOutBy", () => {
	it("should leave out as much on each side as the focus says, adding up to the same", () => {
		// GIVEN a 4:3 photo, which shows 42% of its width
		// WHEN it's cropped at its centre, at its left edge and a third across
		// THEN 58% is left out each time, split by the focus
		expect(leftOutBy(LANDSCAPE, CENTRE)).toEqual({ left: 29, right: 29, top: 0, bottom: 0 });
		expect(leftOutBy(LANDSCAPE, { x: 0, y: 0.5 })).toMatchObject({ left: 0, right: 58 });
		expect(leftOutBy(LANDSCAPE, { x: 0.3, y: 0.5 })).toMatchObject({ left: 17, right: 41 });
	});

	it("should leave out the top and bottom of a picture taller than the frame", () => {
		// GIVEN a phone's screenshot
		const screenshot = { width: 1170, height: 2532 };
		// WHEN it's cropped at its top
		// THEN all its width shows, and only its bottom is left out
		expect(shownPart(screenshot)).toEqual({ width: 1170, height: 2080 });
		expect(leftOutBy(screenshot, { x: 0.5, y: 0 })).toEqual({
			left: 0,
			right: 0,
			top: 0,
			bottom: 18,
		});
	});
});

describe("leftOutWords", () => {
	it("should name only the sides that lose something", () => {
		// GIVEN crops at the centre and at an edge
		// WHEN they're put in words
		// THEN each side is named once, with how much
		expect(leftOutWords(leftOutBy(LANDSCAPE, CENTRE))).toBe(
			"58% of it is left out: 29% at the left and 29% at the right",
		);
		expect(leftOutWords(leftOutBy(LANDSCAPE, { x: 0, y: 0.5 }))).toBe(
			"58% of it is left out, at the right",
		);
	});
});
