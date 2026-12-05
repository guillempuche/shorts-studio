import { draftTextWith } from "@shorts-studio/usecases/test/fonts";
import { describe, expect, it } from "vitest";
import {
	ARIAL_EM_PER_ASS_SIZE,
	captionBand,
	captionLayer,
	readsRightToLeft,
} from "./takumi-layout.ts";

const design = draftTextWith({ groups: [], hook: undefined, style: { highlight: true } });
const fonts = { families: [], emPerAssSize: ARIAL_EM_PER_ASS_SIZE };

/** The flex direction of a caption's word rows, as the layout draws `words`. */
const rowOf = (words: ReadonlyArray<string>) => {
	const band = captionBand(design.layout, design.style);
	const node = captionLayer(
		{ caption: { index: 0, text: words.join(" "), words, spoken: 0, age: 4 }, hook: undefined },
		design,
		band,
		fonts,
	);
	const block = node.children?.[0];
	const layer = block?.type === "container" ? block.children?.[0] : undefined;
	return layer?.style?.flexDirection;
};

describe("readsRightToLeft", () => {
	it("should read text by its first letter, as the bidi rules do", () => {
		// GIVEN Arabic, Hebrew, Latin, and Arabic after a number and quotes
		// WHEN each is checked
		// THEN Arabic and Hebrew read right to left, Latin left to right
		expect(readsRightToLeft("مرحبا بالعالم")).toBe(true);
		expect(readsRightToLeft("שלום עולם")).toBe(true);
		expect(readsRightToLeft("Hello مرحبا")).toBe(false);
		expect(readsRightToLeft('3 "مرحبا"')).toBe(true);
	});
});

describe("captionLayer", () => {
	it("should put an Arabic caption's first word on the right, and a Latin one's on the left", () => {
		// GIVEN an Arabic and a Catalan caption
		// WHEN each is laid out
		// THEN the Arabic words run in a reversed row, the Catalan ones in a plain row
		expect(rowOf(["مرحبا", "بالعالم"])).toBe("row-reverse");
		expect(rowOf(["Bon", "dia"])).toBe("row");
	});
});
