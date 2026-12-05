import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { readShippedFonts, SHIPPED_FONTS_GLOBAL } from "./shipped-fonts.ts";

const globals = globalThis as Record<string, unknown>;

afterEach(() => {
	delete globals[SHIPPED_FONTS_GLOBAL];
});

describe("readShippedFonts", () => {
	it("should list every shipped font with the hash of its own bytes", () => {
		// GIVEN the fonts in the source tree
		// WHEN they're read
		const { fonts, problems } = readShippedFonts();

		// THEN Inter's two weights and the emoji font are there, each hash true to its file
		expect(problems).toEqual([]);
		expect(fonts.map((font) => `${font.face.family} ${font.face.weight}`)).toEqual([
			"Inter 400",
			"Inter 700",
			"Noto Color Emoji 400",
		]);
		for (const font of fonts) {
			const bytes = readFileSync(font.file);
			expect(createHash("sha256").update(bytes).digest("hex"), font.file).toBe(font.hash);
			expect(bytes.length).toBe(font.bytes);
		}
	});

	it("should leave out a font whose file is missing, as a problem doctor reports", () => {
		// GIVEN a binary whose entry points the emoji font at a file that isn't there
		globals[SHIPPED_FONTS_GLOBAL] = { "NotoColorEmoji.ttf": "/nowhere/NotoColorEmoji.ttf" };

		// WHEN the fonts are read
		const { fonts, problems } = readShippedFonts();

		// THEN Inter is still there, and the emoji font is a problem, not a crash
		expect(fonts.map((font) => font.face.family)).toEqual(["Inter", "Inter"]);
		expect(problems).toEqual(["/nowhere/NotoColorEmoji.ttf is missing"]);
	});

	it("should run on with no fonts when the manifest itself is missing", () => {
		// GIVEN no manifest where the binary says it is
		globals[SHIPPED_FONTS_GLOBAL] = { "shipped.json": "/nowhere/shipped.json" };

		// WHEN the fonts are read
		const { fonts, problems } = readShippedFonts();

		// THEN there are none, and the problem names the manifest
		expect(fonts).toEqual([]);
		expect(problems[0]).toContain("/nowhere/shipped.json");
	});
});
