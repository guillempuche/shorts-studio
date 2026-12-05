// The font files Takumi draws text with: every font in `captions.fontsDir`, in the order a
// missing letter falls back through them. Takumi's built-in Geist comes after all of them.
// brand-look later reads the same list from the data folder's `fonts/` instead.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { hashBytes, hashOf } from "@shorts-studio/usecases/files";
import { Effect } from "effect";

const FONT_EXTENSIONS: ReadonlySet<string> = new Set([".ttf", ".otf", ".woff2"]);

export interface FontFile {
	readonly file: string;
	readonly hash: string;
	/** Reads the file; only drawing needs its bytes, the look needs only its hash. */
	readonly read: () => Uint8Array;
}

/** The fonts text can use, and one hash of their bytes for the draft's look. */
export interface FontChain {
	readonly files: ReadonlyArray<FontFile>;
	/** The family tried first, `captions.font`; the others follow in file order. */
	readonly family: string;
	readonly hash: string;
}

/** Hashes by path, size and modification time: `post list` reads every draft's look. */
const hashCache = new Map<string, { readonly stamp: string; readonly hash: string }>();

/** A font file and its hash, read from disk only when it's new or changed since last hashed. */
const fontFile = (file: string): FontFile => {
	const { size, mtimeMs } = statSync(file);
	const stamp = `${size}:${mtimeMs}`;
	const cached = hashCache.get(file);
	const hash = cached?.stamp === stamp ? cached.hash : hashBytes(readFileSync(file));
	hashCache.set(file, { stamp, hash });
	return { file, hash, read: () => readFileSync(file) };
};

/**
 * How many ems one unit of an ASS font size is for this font. libass sizes a font so its OS/2
 * win ascent plus descent fill the size (as VSFilter does); CSS sizes it by its em. Undefined when
 * the tables can't be read, as in a compressed WOFF2.
 */
export const emPerAssSize = (bytes: Uint8Array): number | undefined => {
	// Byte offsets from the OpenType spec: a 12-byte header then 16-byte table records, head's
	// unitsPerEm at 18, OS/2's usWinAscent and usWinDescent at 74 and 76.
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const tagAt = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
	const tableOffset = (tag: string): number | undefined => {
		const count = bytes.length >= 12 ? view.getUint16(4) : 0;
		for (let i = 0; i < count; i++) {
			const record = 12 + 16 * i;
			if (record + 16 > bytes.length) return undefined;
			if (tagAt(record) === tag) return view.getUint32(record + 8);
		}
		return undefined;
	};
	const head = tableOffset("head");
	const os2 = tableOffset("OS/2");
	if (head === undefined || os2 === undefined) return undefined;
	if (head + 20 > bytes.length || os2 + 78 > bytes.length) return undefined;
	const unitsPerEm = view.getUint16(head + 18);
	const winHeight = view.getUint16(os2 + 74) + view.getUint16(os2 + 76);
	return unitsPerEm > 0 && winHeight > 0 ? unitsPerEm / winHeight : undefined;
};

const missingFonts = (dir: string, why: string): ShortsError =>
	fail(
		"missing-tool",
		`captions.fontsDir ${dir} ${why}, so Takumi can't draw the text in the fonts it names.`,
		"Put the caption font files (.ttf, .otf or .woff2) in that folder, or unset captions.fontsDir to draw with Takumi's built-in font.",
	);

/**
 * The chain for `fontsDir` (absolute, or relative to the data folder) and `family`. No folder:
 * no files, and Takumi draws with its built-in font. A folder that's missing or holds no font
 * fails, so text is never drawn in another font without saying so.
 */
export const fontChain = (
	dataDir: string,
	fontsDir: string | undefined,
	family: string,
): Effect.Effect<FontChain, ShortsError> => {
	if (fontsDir === undefined) return Effect.succeed({ files: [], family, hash: hashOf([]) });
	const dir = resolve(dataDir, fontsDir);
	return Effect.try({
		try: () =>
			readdirSync(dir)
				.filter((name) => FONT_EXTENSIONS.has(extname(name).toLowerCase()))
				.sort()
				.map((name) => fontFile(join(dir, name))),
		catch: () => missingFonts(dir, "can't be read"),
	}).pipe(
		Effect.flatMap((files) =>
			files.length === 0
				? Effect.fail(missingFonts(dir, "holds no font file"))
				: Effect.succeed({ files, family, hash: hashOf(files.map((font) => font.hash)) }),
		),
	);
};
