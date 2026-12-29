// Fonts and layouts in memory, for use case tests: the shipped fonts are the repository's own
// Inter files, and the drawer measures and draws without Takumi.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { readFontFace } from "@shorts-studio/domain/font-file";
import { boxOf, type Layout, LINE_HEIGHT, SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { fail, hashBytes, hashOf } from "@shorts-studio/kernel";
import { Effect, Result } from "effect";
import type { Context } from "../context.ts";
import { fontsFolder } from "../fonts.ts";
import type {
	BoxFit,
	DownloadedFont,
	DraftText,
	FontDownloader,
	LayoutDrawer,
	PictureJob,
	SheetJob,
	ShippedFont,
	ShippedFonts,
	TextFonts,
} from "../render/ports.ts";

/** The repository's shipped fonts folder. */
export const SHIPPED_FONTS_DIR = join(import.meta.dirname, "../../../providers/fonts");

export const fontBytes = (file: string): Uint8Array => readFileSync(join(SHIPPED_FONTS_DIR, file));

const shippedFont = (file: string, family?: string): ShippedFont => {
	const bytes = fontBytes(file);
	const face = Result.getOrThrow(readFontFace(bytes));
	return {
		file: join(SHIPPED_FONTS_DIR, file),
		face: family === undefined ? face : { ...face, family, legacyFamily: family },
		hash: hashBytes(bytes),
		source: "shipped",
		bytes: bytes.length,
		licence: "OFL-1.1",
		licenceFile: join(SHIPPED_FONTS_DIR, "OFL-Inter.txt"),
	};
};

/**
 * Inter Regular and Bold, as shipped, and a stand-in for the emoji font (Inter's bytes under its
 * name), so a test reads under a megabyte per render.
 */
export const fakeShippedFonts = (): ShippedFonts["Service"] => ({
	fonts: [
		shippedFont("Inter-Regular.ttf"),
		shippedFont("Inter-Bold.ttf"),
		shippedFont("Inter-Regular.ttf", "Noto Color Emoji"),
	],
	problems: [],
});

/** The same fake for every test: the files don't change. */
export const sharedShippedFonts: ShippedFonts["Service"] = fakeShippedFonts();

/** Letters these tests treat as in no font: Japanese. */
const NOT_IN_ANY_FONT = /[\p{Script=Han}\p{Script=Hiragana}]/u;
/** Emoji, which only the emoji font has. */
const EMOJI = /\p{Extended_Pictographic}/u;

/** A wide letter, as a share of the font size, for measuring without a font. */
const LETTER_EM = 0.6;

export type FakeLayoutDrawer = LayoutDrawer["Service"] & {
	readonly measured: Array<PictureJob>;
	readonly drawn: Array<PictureJob>;
	readonly sheets: Array<SheetJob>;
};

/** A PNG signature followed by what was drawn, so two different pictures never hash alike. */
const fakePng = (drawn: unknown): Uint8Array =>
	new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new TextEncoder().encode(JSON.stringify(drawn))]);

/**
 * Measures each box as if every letter were 0.6 em wide, and draws a PNG signature followed by
 * the job's text, size and crop. A word wider than its box is cut and shrinks the box's text to
 * 75%, unless it has a slash, or wraps: Japanese, and a word whose parts between hyphens fit. With `unavailable`, every call fails as a machine without Takumi does.
 */
export const fakeLayoutDrawer = (options: { readonly unavailable?: boolean } = {}) => {
	const missing = fail(
		"missing-tool",
		"No Takumi here.",
		"Use a machine Takumi ships a build for.",
	);
	const measure = (job: PictureJob): ReadonlyArray<BoxFit> =>
		job.layout.stacks.flatMap((stack) =>
			stack.boxes.map((box) => {
				const given = job.text[box.role] ?? "";
				const words = typeof given === "string" ? given.split(" ") : given;
				const text = words.join(" ");
				const fontSize = box.size * job.look.textSize;
				const width = job.size.width - stack.left - stack.right;
				const widthOf = (letters: string) => letters.length * LETTER_EM * fontSize;
				const pastBox = words
					.map((word) => ({ word, over: Math.ceil(widthOf(word) - width) }))
					.filter(({ over }) => over > 0);
				const wraps = (word: string) =>
					NOT_IN_ANY_FONT.test(word) ||
					(word.includes("-") && word.split("-").every((part) => widthOf(part) <= width));
				const isCut = (word: string) => !wraps(word) && !word.includes("/");
				const scale = pastBox.some(({ word }) => isCut(word)) ? 0.75 : 1;
				const lines = text === "" ? 0 : Math.ceil((widthOf(text) * scale) / width);
				const extraLines = Math.max(0, lines - box.maxLines);
				return {
					role: box.role,
					lines,
					overflow: Math.ceil(extraLines * LINE_HEIGHT * fontSize * scale),
					scale,
					wideWords: pastBox
						.filter(({ word }) => !wraps(word))
						.map(({ word, over }) => ({ text: word, over, cut: isCut(word) })),
					wrappedWords: pastBox.map(({ word }) => word).filter(wraps),
				};
			}),
		);
	const drawer: FakeLayoutDrawer = {
		version: "fake-drawer-1",
		measured: [],
		drawn: [],
		sheets: [],
		// A JPEG signature, then the labels, so a test can read which cells a sheet holds.
		sheet: (job) =>
			options.unavailable
				? Effect.fail(missing)
				: Effect.sync(() => {
						drawer.sheets.push(job);
						const labels = new TextEncoder().encode(job.cells.map((cell) => cell.label).join("\n"));
						return new Uint8Array([0xff, 0xd8, 0xff, ...labels]);
					}),
		measure: (job) =>
			options.unavailable
				? Effect.fail(missing)
				: Effect.sync(() => {
						drawer.measured.push(job);
						return measure(job);
					}),
		draw: (job) =>
			options.unavailable
				? Effect.fail(missing)
				: Effect.sync(() => {
						drawer.drawn.push(job);
						return fakePng([
							job.layout.name,
							job.text,
							job.size,
							job.photo?.position,
							job.look.colours,
						]);
					}),
		drawPhoto: (photo, size) =>
			options.unavailable
				? Effect.fail(missing)
				: Effect.succeed(fakePng(["photo", size, photo.position])),
		missingLetters: (text, fonts, role) => {
			if (options.unavailable) return Effect.fail(missing);
			const hasEmoji = fonts.chains[role].includes("Noto Color Emoji");
			const lacks = (letter: string) =>
				NOT_IN_ANY_FONT.test(letter) || (!hasEmoji && EMOJI.test(letter));
			return Effect.succeed([...new Set([...text].filter(lacks))]);
		},
	};
	return drawer;
};

/** Whether `job`'s layout has a box for `role`: a helper for tests that fill one. */
export const hasBox = (job: PictureJob, role: Parameters<typeof boxOf>[1]): boolean =>
	boxOf(job.layout, role) !== undefined;

export type FakeFontDownloader = FontDownloader["Service"] & {
	readonly asked: Array<{ readonly family: string; readonly weights: ReadonlyArray<number> }>;
};

/**
 * Google Fonts in memory: `families` maps a family to what a download brings. A family not in it
 * is `not-found`; `failAfter` fails the download as a dropped network does.
 */
export const fakeFontDownloader = (
	families: Readonly<Record<string, ReadonlyArray<DownloadedFont>>> = {},
	options: { readonly dropped?: boolean } = {},
): FakeFontDownloader => {
	const downloader: FakeFontDownloader = {
		provider: "fake-fonts",
		keys: [],
		checks: Effect.succeed([]),
		asked: [],
		download: (family, weights) =>
			Effect.suspend(() => {
				downloader.asked.push({ family, weights });
				if (options.dropped) {
					return Effect.fail(
						fail("provider", "The connection dropped.", "Check the network, then run it again."),
					);
				}
				const fonts = families[family];
				return fonts === undefined
					? Effect.fail(fail("not-found", `No family "${family}".`, "Check the name."))
					: Effect.succeed(fonts.filter((font) => weights.includes(font.weight)));
			}),
	};
	return downloader;
};

/** Puts a copy of a shipped font file in the brand's `fonts/`, as `font add` would. */
export const addBrandFont = (ctx: Context, shipped: string, name: string = shipped): string => {
	const file = join(fontsFolder(ctx), name);
	mkdirSync(fontsFolder(ctx), { recursive: true });
	copyFileSync(join(SHIPPED_FONTS_DIR, shipped), file);
	return file;
};

/** `text` as UTF-16 big-endian bytes, as Windows font names are stored. */
const utf16 = (text: string): Uint8Array =>
	new Uint8Array([...text].flatMap((c) => [0, c.charCodeAt(0)]));

const replaceAll = (bytes: Uint8Array, from: Uint8Array, to: Uint8Array): void => {
	for (let at = 0; at + from.length <= bytes.length; at++) {
		if (from.every((byte, i) => bytes[at + i] === byte)) bytes.set(to, at);
	}
};

/**
 * A shipped Inter file whose family is `family` instead, five letters like "Inter", so a test has
 * a family the look doesn't name without another font file in the repository.
 */
export const renamedInter = (shipped: string, family: string): Uint8Array => {
	if (family.length !== "Inter".length) throw new Error("the new family needs five letters");
	const bytes = new Uint8Array(fontBytes(shipped));
	replaceAll(bytes, utf16("Inter"), utf16(family));
	replaceAll(bytes, new TextEncoder().encode("Inter"), new TextEncoder().encode(family));
	return bytes;
};

/** Writes `bytes` into the brand's `fonts/` as `name`. */
export const writeBrandFont = (ctx: Context, name: string, bytes: Uint8Array): string => {
	const file = join(fontsFolder(ctx), name);
	mkdirSync(fontsFolder(ctx), { recursive: true });
	writeFileSync(file, bytes);
	return file;
};

/** The shipped test fonts as a render loads them: bytes read, Inter first, then the emoji stand-in. */
export const shippedTextFonts = (): TextFonts => {
	const files = sharedShippedFonts.fonts.map((font) => ({
		...font,
		bytes: readFileSync(font.file),
	}));
	const chain = ["Inter", "Noto Color Emoji"];
	return {
		files,
		chains: { captions: chain, titles: chain, body: chain },
		assFamily: "Inter",
		hash: hashOf(files.map((font) => font.hash)),
	};
};

/** A draft's text with the default look, bold-outline and the shipped test fonts. */
export const draftTextWith = (
	text: Pick<DraftText, "groups" | "hook"> & {
		readonly style?: Partial<CaptionStyle>;
		readonly layout?: string;
	},
): DraftText => ({
	groups: text.groups,
	hook: text.hook,
	style: { ...DEFAULT_CAPTION_STYLE, ...text.style },
	look: resolveLook(undefined),
	layout: SHIPPED_LAYOUTS.find(
		(layout) => layout.name === (text.layout ?? "bold-outline"),
	) as Layout,
	fonts: shippedTextFonts(),
});
