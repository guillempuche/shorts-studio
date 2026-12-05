// What a font file is, read from its own bytes: its family, weight and style, so `font add` can
// name and refuse files, and the renderers can find the face they need.
//
// Only static TrueType and OpenType files are used: libass reads WOFF2 only when FreeType was
// built with Brotli, and neither renderer picks a variable font's instance the same way.

import { Result } from "effect";

export interface FontFace {
	/** The typographic family (name ID 16, else 1): what Takumi registers and the look names. */
	readonly family: string;
	/**
	 * The legacy family (name ID 1): what libass matches. It differs for weights outside
	 * regular and bold, such as "Inter SemiBold".
	 */
	readonly legacyFamily: string;
	/** OS/2 weight class, 1–1000. */
	readonly weight: number;
	readonly italic: boolean;
	readonly format: "ttf" | "otf";
}

/** Byte offsets from the OpenType spec. */
const TABLE_DIRECTORY = 12;
const TABLE_RECORD = 16;
const NAME_RECORD = 12;
const NAME_ID = { family: 1, typographicFamily: 16 } as const;
const PLATFORM = { mac: 1, windows: 3 } as const;
const WINDOWS_US_ENGLISH = 0x409;

interface Tables {
	readonly view: DataView;
	readonly bytes: Uint8Array;
	/** A table's offset, when the file has it whole. */
	readonly at: (tag: string, minLength: number) => number | undefined;
	readonly has: (tag: string) => boolean;
}

const tablesOf = (bytes: Uint8Array): Tables => {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const count = bytes.length >= TABLE_DIRECTORY ? view.getUint16(4) : 0;
	const records = new Map<string, { readonly offset: number; readonly length: number }>();
	for (let i = 0; i < count; i++) {
		const record = TABLE_DIRECTORY + TABLE_RECORD * i;
		if (record + TABLE_RECORD > bytes.length) break;
		const tag = String.fromCharCode(...bytes.subarray(record, record + 4));
		records.set(tag, { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) });
	}
	return {
		view,
		bytes,
		has: (tag) => records.has(tag),
		at: (tag, minLength) => {
			const table = records.get(tag);
			if (table === undefined || table.length < minLength) return undefined;
			return table.offset + minLength <= bytes.length ? table.offset : undefined;
		},
	};
};

/** What the first four bytes say the file is: a font we use, or why not. */
const formatOf = (bytes: Uint8Array): Result.Result<FontFace["format"], string> => {
	const magic = String.fromCharCode(...bytes.subarray(0, 4));
	if (magic === "\u0000\u0001\u0000\u0000" || magic === "true") return Result.succeed("ttf");
	if (magic === "OTTO") return Result.succeed("otf");
	if (magic === "wOF2" || magic === "wOFF") {
		return Result.fail("it's a WOFF web font; use the .ttf or .otf file of the same font");
	}
	if (magic === "ttcf") {
		return Result.fail("it's a font collection; use one .ttf or .otf file per weight");
	}
	return Result.fail("it isn't a TrueType or OpenType font");
};

/** A name record's text: Windows names are UTF-16, Mac Roman ones are read as Latin-1. */
const nameText = (tables: Tables, platform: number, start: number, length: number): string => {
	if (platform !== PLATFORM.windows)
		return String.fromCharCode(...tables.bytes.subarray(start, start + length));
	let text = "";
	for (let at = start; at + 1 < start + length; at += 2) {
		text += String.fromCharCode(tables.view.getUint16(at));
	}
	return text;
};

const nameRank = (platform: number, language: number): number => {
	if (platform === PLATFORM.windows) return language === WINDOWS_US_ENGLISH ? 0 : 1;
	return platform === PLATFORM.mac ? 2 : 3;
};

/** Name `id`, preferring Windows US English, then any Windows name, then a Mac one. */
const nameOf = (tables: Tables, id: number): string | undefined => {
	const table = tables.at("name", 6);
	if (table === undefined) return undefined;
	const { view } = tables;
	const count = view.getUint16(table + 2);
	const stringStorage = table + view.getUint16(table + 4);
	const found: Array<{ readonly rank: number; readonly text: string }> = [];
	for (let i = 0; i < count; i++) {
		const record = table + 6 + NAME_RECORD * i;
		if (record + NAME_RECORD > tables.bytes.length) break;
		if (view.getUint16(record + 6) !== id) continue;
		const platform = view.getUint16(record);
		const language = view.getUint16(record + 4);
		const start = stringStorage + view.getUint16(record + 10);
		const length = view.getUint16(record + 8);
		if (start + length > tables.bytes.length) continue;
		found.push({
			rank: nameRank(platform, language),
			text: nameText(tables, platform, start, length),
		});
	}
	return found.sort((a, b) => a.rank - b.rank)[0]?.text.trim() || undefined;
};

/** Italic by OS/2's selection flags, else by head's style bits. */
const isItalic = (tables: Tables): boolean => {
	const os2 = tables.at("OS/2", 64);
	if (os2 !== undefined) return (tables.view.getUint16(os2 + 62) & 0b1) !== 0;
	const head = tables.at("head", 46);
	return head !== undefined && (tables.view.getUint16(head + 44) & 0b10) !== 0;
};

/** The face a font file holds, or why shorts-studio can't use it. */
export const readFontFace = (bytes: Uint8Array): Result.Result<FontFace, string> =>
	Result.flatMap(formatOf(bytes), (format) => {
		const tables = tablesOf(bytes);
		if (tables.has("fvar")) {
			return Result.fail("it's a variable font; use its static .ttf or .otf files, one per weight");
		}
		const legacyFamily = nameOf(tables, NAME_ID.family);
		const os2 = tables.at("OS/2", 6);
		if (legacyFamily === undefined || os2 === undefined) {
			return Result.fail("it has no readable family name or weight (a damaged or cut-short file)");
		}
		return Result.succeed({
			family: nameOf(tables, NAME_ID.typographicFamily) ?? legacyFamily,
			legacyFamily,
			weight: tables.view.getUint16(os2 + 4),
			italic: isItalic(tables),
			format,
		});
	});

/**
 * How many ems one unit of an ASS font size is for this font. libass sizes a font so its OS/2
 * win ascent plus descent fill the size (as VSFilter does); CSS sizes it by its em. Undefined when
 * the tables can't be read.
 */
export const emPerAssSize = (bytes: Uint8Array): number | undefined => {
	const tables = tablesOf(bytes);
	const head = tables.at("head", 20);
	const os2 = tables.at("OS/2", 78);
	if (head === undefined || os2 === undefined) return undefined;
	const unitsPerEm = tables.view.getUint16(head + 18);
	const winHeight = tables.view.getUint16(os2 + 74) + tables.view.getUint16(os2 + 76);
	return unitsPerEm > 0 && winHeight > 0 ? unitsPerEm / winHeight : undefined;
};
