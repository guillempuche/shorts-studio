import { describe, expect, it } from "vitest";
import { emPerAssSize } from "./fonts.ts";

/** A font file with only a table directory, a `head` and an `OS/2` table: what the scale reads. */
const fontWith = (unitsPerEm: number, winAscent: number, winDescent: number): Uint8Array => {
	const head = 12 + 2 * 16;
	const os2 = head + 54;
	const bytes = new Uint8Array(os2 + 96);
	const view = new DataView(bytes.buffer);
	view.setUint16(4, 2);
	const record = (at: number, tag: string, offset: number) => {
		for (let i = 0; i < 4; i++) bytes[at + i] = tag.charCodeAt(i);
		view.setUint32(at + 8, offset);
	};
	record(12, "head", head);
	record(28, "OS/2", os2);
	view.setUint16(head + 18, unitsPerEm);
	view.setUint16(os2 + 74, winAscent);
	view.setUint16(os2 + 76, winDescent);
	return bytes;
};

describe("emPerAssSize", () => {
	it("should give the em that one ASS size unit is, from the font's win height", () => {
		// GIVEN Arial's metrics: 2048 units per em, win ascent 1854 and descent 434
		// WHEN its scale is read
		// THEN one ASS unit is 2048 / 2288 of an em, as libass draws it
		expect(emPerAssSize(fontWith(2048, 1854, 434))).toBeCloseTo(2048 / 2288, 6);
	});

	it("should give nothing for a file whose tables can't be read", () => {
		// GIVEN a compressed or cut-short file
		// WHEN its scale is read
		// THEN there is none, so the caller falls back
		expect(emPerAssSize(new TextEncoder().encode("wOF2 compressed"))).toBeUndefined();
		expect(emPerAssSize(fontWith(2048, 1854, 434).subarray(0, 60))).toBeUndefined();
	});
});
