import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { describe, expect, it } from "vitest";
import { fontLibrary, fontsFolder, loadTextFonts, lookFontsHash } from "./fonts.ts";
import { testContext } from "./test/context.ts";
import { run, runFailure } from "./test/fakes.ts";
import { addBrandFont, renamedInter, writeBrandFont } from "./test/fonts.ts";

describe("fontLibrary", () => {
	it("should have only the shipped fonts on a fresh install", async () => {
		// GIVEN no fonts/ folder
		const ctx = testContext();

		// WHEN the library is read
		const library = await run(fontLibrary(ctx));

		// THEN it holds the shipped families and skips nothing
		expect(library.files.every((font) => font.source === "shipped")).toBe(true);
		expect(library.skipped).toEqual([]);
	});

	it("should let a brand Inter replace the shipped one whole, and skip duplicates and non-fonts", async () => {
		// GIVEN fonts/ with Inter Bold twice and a text file named like a font
		const ctx = testContext();
		addBrandFont(ctx, "Inter-Bold.ttf", "a-inter-bold.ttf");
		addBrandFont(ctx, "Inter-Bold.ttf", "b-inter-bold.ttf");
		writeFileSync(join(fontsFolder(ctx), "notes.ttf"), "not a font");

		// WHEN the library is read
		const library = await run(fontLibrary(ctx));

		// THEN Inter is the brand's single file, the shipped Inter is gone, and the rest are skipped
		const inter = library.files.filter((font) => font.face.family === "Inter");
		expect(inter.map((font) => font.source)).toEqual(["brand"]);
		expect(library.skipped.map((s) => basename(s.file))).toEqual(["b-inter-bold.ttf", "notes.ttf"]);
		expect(library.skipped[0]?.why).toContain("a-inter-bold.ttf");
	});
});

describe("loadTextFonts", () => {
	it("should fail missing-tool, naming the family and font add, when the look names one with no file", async () => {
		// GIVEN a look naming Lora, which has no file
		const ctx = testContext();
		const look = resolveLook({ fonts: { titles: "Lora" } });

		// WHEN its fonts are loaded
		const error = await runFailure(loadTextFonts(ctx, look));

		// THEN nothing is drawn in another font: it fails with how to add Lora
		expect(error.code).toBe("missing-tool");
		expect(error.message).toContain('"Lora"');
		expect(error.fix).toContain('shorts-studio font add --google "Lora"');
	});

	it("should chain each role's family first, then the look's others, then the shipped ones", async () => {
		// GIVEN a look whose titles are in the emoji font's family and the rest in Inter
		const ctx = testContext();
		const look = resolveLook({ fonts: { titles: "Noto Color Emoji" } });

		// WHEN its fonts are loaded
		const fonts = await run(loadTextFonts(ctx, look));

		// THEN titles try their family first, captions Inter first, and each family comes once
		expect(fonts.chains.titles).toEqual(["Noto Color Emoji", "Inter"]);
		expect(fonts.chains.captions).toEqual(["Inter", "Noto Color Emoji"]);
		// AND libass gets the caption family's bold face by the name it matches
		expect(fonts.assFamily).toBe("Inter");
	});

	it("should hash the same bytes the look hashes, and change when a brand file changes", async () => {
		// GIVEN the default look
		const ctx = testContext();
		const look = resolveLook(undefined);
		const before = await run(lookFontsHash(ctx, look));

		// WHEN the fonts are loaded, then the brand adds its own Inter
		const loaded = await run(loadTextFonts(ctx, look));
		addBrandFont(ctx, "Inter-Regular.ttf");
		const after = await run(lookFontsHash(ctx, look));

		// THEN what a render draws hashes as the look did, and the new file changes the look
		expect(loaded.hash).toBe(before);
		expect(after).not.toBe(before);
	});

	it("should leave the look as it was when a font the look doesn't name is added", async () => {
		// GIVEN the default look, and its hash
		const ctx = testContext();
		const look = resolveLook(undefined);
		const before = await run(lookFontsHash(ctx, look));

		// WHEN a family the look doesn't name is added
		writeBrandFont(ctx, "lorem-700.ttf", renamedInter("Inter-Bold.ttf", "Lorem"));

		// THEN the look is unchanged, though the library has the new family
		expect(await run(lookFontsHash(ctx, look))).toBe(before);
		expect((await run(fontLibrary(ctx))).files.some((f) => f.face.family === "Lorem")).toBe(true);
	});
});
