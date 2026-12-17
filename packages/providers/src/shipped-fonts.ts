// The fonts shorts-studio ships (Inter, Noto Color Emoji), listed in fonts/shipped.json with each
// file's family, size, SHA-256 and licence. From the source tree they're read beside this package;
// a release binary embeds them, and its entry (scripts/build-binary.ts) names where in a global,
// not a SHORTS_* variable, which would read as an unknown setting.

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type ShippedFont, ShippedFonts } from "@shorts-studio/usecases/render/ports";
import { Layer, Option, Schema } from "effect";

/** The global a release binary's entry sets: each shipped file's name, and where to read it. */
export const SHIPPED_FONTS_GLOBAL = "__shortsStudioShippedFonts";

const SOURCE_FOLDER = join(import.meta.dirname, "..", "fonts");

const Manifest = Schema.Struct({
	fonts: Schema.Array(
		Schema.Struct({
			file: Schema.String,
			family: Schema.String,
			legacyFamily: Schema.String,
			weight: Schema.Int,
			italic: Schema.Boolean,
			bytes: Schema.Int,
			sha256: Schema.String,
			licence: Schema.String,
			licenceFile: Schema.String,
			source: Schema.String,
		}),
	),
});

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(Manifest));

/** The manifest, or undefined when it can't be read: every command still runs, and doctor says so. */
const readManifest = (): typeof Manifest.Type | undefined => {
	try {
		return Option.getOrUndefined(decodeManifest(readFileSync(shippedPath("shipped.json"), "utf8")));
	} catch {
		return undefined;
	}
};

/** Where `name` is read from: inside the binary when its entry says so, else the source tree. */
export const shippedPath = (name: string): string => {
	const embedded = (globalThis as Record<string, unknown>)[SHIPPED_FONTS_GLOBAL] as
		| Readonly<Record<string, string>>
		| undefined;
	return embedded?.[name] ?? join(SOURCE_FOLDER, name);
};

const sizeOf = (file: string): number | undefined => {
	try {
		return statSync(file).size;
	} catch {
		return undefined;
	}
};

/**
 * The shipped fonts whose file is there at its size; the others are problems `doctor` reports.
 * Their hashes come from the manifest: the 10 MB emoji file is never read just to hash it.
 */
export const readShippedFonts = (): ShippedFonts["Service"] => {
	const manifest = readManifest();
	if (manifest === undefined) {
		return { fonts: [], problems: [`${shippedPath("shipped.json")} is missing or damaged`] };
	}
	const fonts: Array<ShippedFont> = [];
	const problems: Array<string> = [];
	for (const font of manifest.fonts) {
		const file = shippedPath(font.file);
		const size = sizeOf(file);
		if (size !== font.bytes) {
			problems.push(
				size === undefined
					? `${file} is missing`
					: `${file} is ${size} bytes, not the ${font.bytes} shorts-studio shipped`,
			);
			continue;
		}
		fonts.push({
			file,
			face: {
				family: font.family,
				legacyFamily: font.legacyFamily,
				weight: font.weight,
				italic: font.italic,
				format: "ttf",
			},
			hash: font.sha256,
			source: "shipped",
			bytes: font.bytes,
			licence: font.licence,
			licenceFile: shippedPath(font.licenceFile),
		});
	}
	return { fonts, problems };
};

export const shippedFontsLayer = Layer.sync(ShippedFonts, readShippedFonts);
