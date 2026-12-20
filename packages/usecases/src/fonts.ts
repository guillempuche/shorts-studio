// The font files text is drawn with: the brand's, in the data folder's `fonts/`, and the ones
// shorts-studio ships. Text is never drawn in a font looked up by name on the system.
//
// A role's chain is the look's family for it, then the look's other families, then the shipped
// ones: a missing letter falls back along it. Only files in a chain count, so adding a font the
// look doesn't name changes no draft.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { type FontFace, readFontFace } from "@shorts-studio/domain/font-file";
import type { FontRole, ResolvedLook } from "@shorts-studio/domain/manifest/resolved-look";
import { Effect, Result } from "effect";
import { brandFileOf, type Context } from "./context.ts";
import { hashBytes, hashOf } from "./files.ts";
import { type FontFile, ShippedFonts, type TextFonts } from "./render/ports.ts";

export const FONT_EXTENSIONS: ReadonlySet<string> = new Set([".ttf", ".otf"]);

/** The data folder's `fonts/`, where `font add` puts the brand's font files. */
export const fontsFolder = (ctx: Context): string => join(ctx.paths.data, "fonts");

/** A file in `fonts/` that isn't used, and why. */
export interface SkippedFont {
	readonly file: string;
	readonly why: string;
}

export interface FontLibrary {
	/**
	 * The brand's faces, then the shipped ones whose family the brand doesn't have. Shipped ones
	 * carry their licence.
	 */
	readonly files: ReadonlyArray<FontFile & { readonly licence?: string }>;
	readonly skipped: ReadonlyArray<SkippedFont>;
}

/** Faces read by path, size and modification time: `post list` reads every draft's look. */
const readCache = new Map<
	string,
	{ readonly stamp: string; readonly face: Result.Result<FontFace, string>; readonly hash: string }
>();

const readBrandFile = (file: string) => {
	const { size, mtimeMs } = statSync(file);
	const stamp = `${size}:${mtimeMs}`;
	const cached = readCache.get(file);
	if (cached?.stamp === stamp) return cached;
	const bytes = readFileSync(file);
	const read = { stamp, face: readFontFace(bytes), hash: hashBytes(bytes) };
	readCache.set(file, read);
	return read;
};

/** A face's identity: two files with the same one draw the same letters. */
export const faceKey = (face: FontFace): string =>
	`${face.family.toLowerCase()}|${face.weight}|${face.italic ? "italic" : "upright"}`;

/** The brand's font files in `fonts/`, by file name, and the shipped ones. */
export const fontLibrary = Effect.fn("fonts.library")(function* (ctx: Context) {
	const shipped = yield* ShippedFonts;
	const dir = fontsFolder(ctx);
	const names = yield* Effect.try({
		try: () =>
			existsSync(dir)
				? readdirSync(dir)
						.filter((name) => FONT_EXTENSIONS.has(extname(name).toLowerCase()))
						.sort()
				: [],
		catch: () => fail("failed", `${dir} can't be read.`, "Check that it's a folder you can read."),
	});
	const brand: Array<FontFile> = [];
	const skipped: Array<SkippedFont> = [];
	const seen = new Map<string, string>();
	for (const name of names) {
		const file = join(dir, name);
		const read = yield* Effect.try({
			try: () => readBrandFile(file),
			catch: () => fail("failed", `${file} can't be read.`, "Check that it's a file you can read."),
		});
		if (Result.isFailure(read.face)) {
			skipped.push({ file, why: `not used: ${read.face.failure}` });
			continue;
		}
		const face = read.face.success;
		const first = seen.get(faceKey(face));
		if (first !== undefined) {
			skipped.push({ file, why: `not used: ${first} has the same family, weight and style` });
			continue;
		}
		seen.set(faceKey(face), name);
		brand.push({ file, face, hash: read.hash, source: "brand" });
	}
	// A brand face of a shipped family replaces the shipped one whole, so its letters never mix.
	const brandFamilies = new Set(brand.map((font) => font.face.family.toLowerCase()));
	const library: FontLibrary = {
		files: [
			...brand,
			...shipped.fonts.filter((font) => !brandFamilies.has(font.face.family.toLowerCase())),
		],
		skipped,
	};
	return library;
});

/** The families the library has, each once, as their files name them. */
export const familiesOf = (library: FontLibrary): ReadonlyArray<string> => [
	...new Map(
		library.files.map((font) => [font.face.family.toLowerCase(), font.face.family]),
	).values(),
];

const hasFamily = (library: FontLibrary, family: string): boolean =>
	library.files.some((font) => font.face.family.toLowerCase() === family.toLowerCase());

/** The families the look names that have no file. */
export const missingFamilies = (
	library: FontLibrary,
	look: ResolvedLook,
): ReadonlyArray<string> => [
	...new Set(Object.values(look.fonts).filter((family) => !hasFamily(library, family))),
];

/** The fix for a family with no file. */
export const addFontFix = (family: string): string =>
	`Add it: font add --google "${family}", or font add --file <its .ttf or .otf file>. font list shows the families there are.`;

export const missingFont = (ctx: Context, family: string): ShortsError =>
	fail(
		"missing-tool",
		`No font file has the family "${family}", which ${brandFileOf(ctx)}'s look names, so text can't be drawn in it.`,
		addFontFix(family),
	);

/** Each role's fallback chain: its family, the look's other families, then the shipped ones. */
const chainsOf = (library: FontLibrary, look: ResolvedLook): TextFonts["chains"] => {
	const shippedFamilies = library.files
		.filter((font) => font.source === "shipped")
		.map((font) => font.face.family);
	const lookFamilies = Object.values(look.fonts);
	const chain = (role: FontRole) => {
		const families: Array<string> = [];
		for (const family of [look.fonts[role], ...lookFamilies, ...shippedFamilies]) {
			if (!families.some((f) => f.toLowerCase() === family.toLowerCase())) families.push(family);
		}
		return families;
	};
	return { captions: chain("captions"), titles: chain("titles"), body: chain("body") };
};

/** The files the chains use, in library order. */
const usedFiles = (library: FontLibrary, chains: TextFonts["chains"]): ReadonlyArray<FontFile> => {
	const used = new Set(
		Object.values(chains)
			.flat()
			.map((family) => family.toLowerCase()),
	);
	return library.files.filter((font) => used.has(font.face.family.toLowerCase()));
};

/**
 * One hash of the bytes of every file the look's text can use, fallbacks included: part of the
 * draft's look. Read from the cache, so it never reads the shipped files.
 */
export const lookFontsHash = Effect.fn("fonts.lookHash")(function* (
	ctx: Context,
	look: ResolvedLook,
) {
	const library = yield* fontLibrary(ctx);
	const missing = missingFamilies(library, look)[0];
	if (missing !== undefined) return yield* missingFont(ctx, missing);
	return hashOf(usedFiles(library, chainsOf(library, look)).map((font) => font.hash));
});

/** The face libass draws captions with: the caption family's upright face nearest bold. */
const assFaceOf = (files: ReadonlyArray<FontFile>, family: string): FontFace | undefined =>
	files
		.filter((font) => font.face.family.toLowerCase() === family.toLowerCase())
		.map((font) => font.face)
		.sort(
			(a, b) =>
				Number(a.italic) - Number(b.italic) || Math.abs(a.weight - 700) - Math.abs(b.weight - 700),
		)[0];

/**
 * The fonts for drawing the look's text, each file read once. The hash is of the bytes read, so
 * a font replaced while this runs can't be drawn under another file's hash. Fails `missing-tool`
 * when the look names a family with no file.
 */
export const loadTextFonts = Effect.fn("fonts.load")(function* (ctx: Context, look: ResolvedLook) {
	const library = yield* fontLibrary(ctx);
	const missing = missingFamilies(library, look)[0];
	if (missing !== undefined) return yield* missingFont(ctx, missing);
	const chains = chainsOf(library, look);
	const files = yield* Effect.forEach(usedFiles(library, chains), (font) =>
		Effect.try({
			try: () => {
				const bytes = readFileSync(font.file);
				// Shipped files keep the manifest's hash: ShippedFonts already left out any of the wrong size.
				const hash = font.source === "shipped" ? font.hash : hashBytes(bytes);
				return { ...font, hash, bytes };
			},
			catch: () =>
				fail(
					font.source === "shipped" ? "missing-tool" : "failed",
					`The font file ${font.file} can't be read.`,
					font.source === "shipped"
						? "Reinstall shorts-studio: its own fonts are missing."
						: "Check that it's a file you can read, or remove it from fonts/.",
				),
		}),
	);
	const textFonts: TextFonts = {
		files,
		chains,
		assFamily: assFaceOf(files, look.fonts.captions)?.legacyFamily ?? look.fonts.captions,
		hash: hashOf(files.map((font) => font.hash)),
	};
	return textFonts;
});
