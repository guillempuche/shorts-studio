import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { emPerAssSize, readFontFace } from "./font-file.ts";

const SHIPPED = join(import.meta.dirname, "../../providers/fonts");
const shipped = (file: string): Uint8Array => readFileSync(join(SHIPPED, file));

/** A font file with only a table directory: enough to tell what kind of file it is. */
const withTables = (magic: string, tags: ReadonlyArray<string>): Uint8Array => {
	const bytes = new Uint8Array(12 + 16 * tags.length);
	bytes.set([...magic].map((c) => c.charCodeAt(0)));
	new DataView(bytes.buffer).setUint16(4, tags.length);
	for (const [i, tag] of tags.entries()) {
		bytes.set(
			[...tag].map((c) => c.charCodeAt(0)),
			12 + 16 * i,
		);
	}
	return bytes;
};

/** A font file with only a table directory, a `head` and an `OS/2` table: what the scale reads. */
const fontWith = (unitsPerEm: number, winAscent: number, winDescent: number): Uint8Array => {
	const head = 12 + 2 * 16;
	const os2 = head + 54;
	const bytes = new Uint8Array(os2 + 96);
	const view = new DataView(bytes.buffer);
	view.setUint16(4, 2);
	const record = (at: number, tag: string, offset: number, length: number) => {
		for (let i = 0; i < 4; i++) bytes[at + i] = tag.charCodeAt(i);
		view.setUint32(at + 8, offset);
		view.setUint32(at + 12, length);
	};
	record(12, "head", head, 54);
	record(28, "OS/2", os2, 96);
	view.setUint16(head + 18, unitsPerEm);
	view.setUint16(os2 + 74, winAscent);
	view.setUint16(os2 + 76, winDescent);
	return bytes;
};

const whyNot = (bytes: Uint8Array): string =>
	Result.match(readFontFace(bytes), { onSuccess: () => "", onFailure: (why) => why });

describe("readFontFace", () => {
	it("should read the shipped Inter's family, weight and style", () => {
		// GIVEN Inter Regular and Bold
		// WHEN their faces are read
		const regular = readFontFace(shipped("Inter-Regular.ttf"));
		const bold = readFontFace(shipped("Inter-Bold.ttf"));

		// THEN both are the family Inter, at 400 and 700, upright
		expect(Result.getOrThrow(regular)).toEqual({
			family: "Inter",
			legacyFamily: "Inter",
			weight: 400,
			italic: false,
			format: "ttf",
		});
		expect(Result.getOrThrow(bold)).toMatchObject({ family: "Inter", weight: 700 });
	});

	it("should read the emoji font's family", () => {
		// GIVEN the shipped Noto Color Emoji
		// WHEN its face is read
		// THEN it names its family
		expect(Result.getOrThrow(readFontFace(shipped("NotoColorEmoji.ttf"))).family).toBe(
			"Noto Color Emoji",
		);
	});

	it("should refuse web fonts, collections, variable fonts and other files, saying why", () => {
		// GIVEN a WOFF2 file, a collection, a variable font and a PNG
		// WHEN each is read
		// THEN each is refused with what to use instead
		expect(whyNot(withTables("wOF2", []))).toContain("WOFF");
		expect(whyNot(withTables("ttcf", []))).toContain("collection");
		expect(whyNot(withTables("\u0000\u0001\u0000\u0000", ["fvar", "name"]))).toContain("variable");
		expect(whyNot(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toContain("isn't a TrueType");
	});

	it("should refuse a font cut short before its names", () => {
		// GIVEN the first kilobyte of Inter
		const cut = shipped("Inter-Regular.ttf").subarray(0, 1024);

		// WHEN it's read
		// THEN it's refused as damaged, not read as a font
		expect(whyNot(cut)).toContain("damaged");
	});
});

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
	it("should give Inter's ratio of em to its full height", () => {
		// GIVEN Inter Bold
		// WHEN its ASS size ratio is read
		const ratio = emPerAssSize(shipped("Inter-Bold.ttf"));

		// THEN one ASS size unit is less than an em, as for any font with room above and below
		expect(ratio).toBeGreaterThan(0.6);
		expect(ratio).toBeLessThan(1);
	});
});
