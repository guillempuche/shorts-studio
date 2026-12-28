// Every shipped layout drawn by Takumi with the shipped fonts, against its reference picture in
// src/test/references/. Run before any Takumi upgrade, and after changing a layout or box style.
//
// UPDATE_REFERENCES=1 writes the pictures again; look at every one before committing.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { emPerAssSize } from "@shorts-studio/domain/font-file";
import { type Layout, SHIPPED_LAYOUTS, sizesOf } from "@shorts-studio/domain/layouts";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { SLIDE_SIZES } from "@shorts-studio/domain/render/numbers";
import type { TextFrame } from "@shorts-studio/domain/text-timeline";
import { hashOf } from "@shorts-studio/kernel";
import { SAMPLE_TEXTS } from "@shorts-studio/usecases/operations/layout";
import type { PictureJob, TextFonts } from "@shorts-studio/usecases/render/ports";
import { Renderer as Takumi } from "@takumi-rs/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readShippedFonts } from "./shipped-fonts.ts";
import { makeTextLayers } from "./takumi.ts";
import { captionBand, captionLayer } from "./takumi-layout.ts";
import { decodePng } from "./test/png.ts";

const REFERENCES = join(import.meta.dirname, "test", "references");
const UPDATE = process.env["UPDATE_REFERENCES"] === "1";

/** The shipped fonts, as a draft loads them: Inter, then Noto Color Emoji. */
const shipped = (): TextFonts => {
	const files = readShippedFonts().fonts.map((font) => ({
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

const FONTS = shipped();
const LOOK = resolveLook(undefined);
const layout = (name: string): Layout => SHIPPED_LAYOUTS.find((l) => l.name === name) as Layout;

/** How many pixels differ in any channel by more than 24 levels: anti-aliasing differs by platform. */
const differing = (a: Uint8Array, b: Uint8Array): number => {
	let count = 0;
	for (let i = 0; i < a.length; i += 4) {
		if ([0, 1, 2, 3].some((c) => Math.abs((a[i + c] ?? 0) - (b[i + c] ?? 0)) > 24)) count++;
	}
	return count;
};

/** Checks `png` against its reference, or writes it with UPDATE_REFERENCES=1. */
const matchesReference = (name: string, png: Uint8Array) => {
	const file = join(REFERENCES, `${name}.png`);
	if (UPDATE) {
		mkdirSync(REFERENCES, { recursive: true });
		writeFileSync(file, png);
	}
	const drawn = decodePng(png);
	const reference = decodePng(readFileSync(file));
	expect([drawn.width, drawn.height]).toEqual([reference.width, reference.height]);
	expect(differing(drawn.rgba, reference.rgba)).toBeLessThan(0.002 * drawn.width * drawn.height);
};

const captionState = (
	words: ReadonlyArray<string>,
	spoken: number,
	age: number,
): TextFrame["caption"] => ({
	index: 0,
	text: words.join(" "),
	words,
	spoken,
	age,
});

const QUIET = ["Find", "the", "quiet", "hour"];

describe("caption layouts", () => {
	const highlighted: CaptionStyle = { ...DEFAULT_CAPTION_STYLE, highlight: true };
	const cases: ReadonlyArray<{
		readonly name: string;
		readonly layout: string;
		readonly state: TextFrame;
		readonly style?: CaptionStyle;
	}> = [
		{
			name: "caption",
			layout: "bold-outline",
			state: { caption: captionState(QUIET, 0, 4), hook: undefined },
		},
		{
			name: "caption-half-spoken",
			layout: "bold-outline",
			state: { caption: captionState(QUIET, 2, 4), hook: undefined },
		},
		{
			name: "caption-pop-in-first-frame",
			layout: "bold-outline",
			state: { caption: captionState(QUIET, 1, 0), hook: undefined },
		},
		{
			name: "hook-sliding-in",
			layout: "bold-outline",
			state: { caption: undefined, hook: { text: "Forgive yourself, absurdly", age: 3 } },
		},
		{
			name: "markup-and-emoji",
			layout: "bold-outline",
			state: { caption: captionState(["R&D", "<b>", '"quoted"', "🔥"], 1, 4), hook: undefined },
		},
		{
			name: "long-word",
			layout: "bold-outline",
			state: {
				caption: captionState(["Antidisestablishmentarianism", "now"], 0, 4),
				hook: undefined,
			},
		},
		{
			name: "large-font",
			layout: "bold-outline",
			style: { ...highlighted, fontSize: 160 },
			state: {
				caption: captionState(["Big", "and", "bold", "words"], 0, 4),
				hook: { text: "Big hook", age: 8 },
			},
		},
		{
			name: "boxed-caption-half-spoken",
			layout: "boxed",
			state: { caption: captionState(QUIET, 2, 4), hook: undefined },
		},
		{
			name: "boxed-hook-and-caption",
			layout: "boxed",
			state: { caption: captionState(QUIET, 0, 4), hook: { text: "Wake before the sun", age: 8 } },
		},
	];

	for (const { name, layout: layoutName, state, style: own } of cases) {
		it(`should draw ${name} as its reference picture`, async () => {
			// GIVEN Takumi with the shipped fonts
			const takumi = new Takumi();
			for (const font of FONTS.files)
				await takumi.registerFont({ data: font.bytes, name: font.face.family });
			const style = own ?? highlighted;
			const design = { style, layout: layout(layoutName), look: LOOK };
			const band = captionBand(design.layout, style);
			const bold = FONTS.files.find((font) => font.face.weight === 700);

			// WHEN the state is drawn
			const png = await takumi.render(
				captionLayer(state, design, band, {
					families: FONTS.chains.captions,
					emPerAssSize: emPerAssSize(bold?.bytes ?? new Uint8Array()) ?? 1,
				}),
				{ width: FRAME.width, height: band.height, fontFamilies: [...FONTS.chains.captions] },
			);

			// THEN it matches its reference
			matchesReference(name, new Uint8Array(png));
		});
	}
});

describe("text that mixes directions", () => {
	const layers = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core")));

	/**
	 * The colours of the band's words from left to right, each once however many letters it has. A
	 * column with both colours is skipped: it can't say which word comes first.
	 */
	const coloursAcross = (rgba: Uint8Array): ReadonlyArray<string> => {
		const seen: Array<string> = [];
		for (let x = 0; x < FRAME.width; x++) {
			const colours = new Set<string>();
			for (let i = 4 * x; i < rgba.length; i += 4 * FRAME.width) {
				const [r = 0, g = 0, b = 0, a = 0] = rgba.subarray(i, i + 4);
				if (a === 255 && r > 240 && g > 200) colours.add(b < 80 ? "spoken" : "waiting");
			}
			const [colour, other] = [...colours];
			if (colour !== undefined && other === undefined && seen.at(-1) !== colour) seen.push(colour);
		}
		return seen;
	};

	it("should still wrap a text without spaces that has a Hebrew word in it", async () => {
		// GIVEN a slide body of Japanese that ends in Hebrew: one long word, several lines tall
		const job: PictureJob = {
			layout: layout("photo-bottom"),
			look: LOOK,
			fonts: FONTS,
			size: { width: 1080, height: 1350 },
			text: { title: "Title", body: `${"日本語の長い文章".repeat(9)}שלום` },
		};

		// WHEN it's drawn
		const png = decodePng(await Effect.runPromise(layers.drawer.draw(job)));

		// THEN no letter reaches the slide's right edge, where an unwrapped line would run off
		const atEdge = Array.from({ length: png.height }, (_, y) => (y + 1) * png.width - 1);
		expect(atEdge.filter((at) => (png.rgba[at * 4] ?? 0) > 200)).toEqual([]);
	});

	/**
	 * The widths of the words on a picture's first row of white letters, from left to right. The
	 * shipped fonts have no Hebrew, so Takumi draws a box per letter: a long word is a wide one.
	 * Those boxes are under 30 pixels apart in a word, and over 35 between two.
	 */
	const firstRowWidths = (rgba: Uint8Array): ReadonlyArray<number> => {
		const isLetter = (x: number, y: number) =>
			[0, 1, 2, 3].every((c) => (rgba[4 * (y * FRAME.width + x) + c] ?? 0) > 230);
		const columns = Array.from({ length: FRAME.width }, (_, x) => x);
		const rows = Array.from({ length: rgba.length / (4 * FRAME.width) }, (_, y) =>
			columns.some((x) => isLetter(x, y)),
		);
		const top = rows.indexOf(true);
		const middle = Math.round((top + rows.indexOf(false, top)) / 2);
		const inked = columns.filter((x) => {
			for (let y = top; y <= 2 * middle - top; y++) if (isLetter(x, y)) return true;
			return false;
		});
		const widths: Array<number> = [];
		let start = inked[0] ?? 0;
		inked.forEach((x, i) => {
			const next = inked[i + 1];
			if (next !== undefined && next - x < 33) return;
			widths.push(x - start);
			start = next ?? 0;
		});
		return widths;
	};

	it("should run a hook's Hebrew phrase from the right inside English", async () => {
		// GIVEN a hook of "I ‹one letter› ‹seven letters› ok"
		const text = { ...captionOf([], 0, "bold-outline"), groups: [], hook: "I ב אבגדהוז ok" };

		// WHEN it's drawn, once it has slid in
		const rgba = await Effect.runPromise(layers.at(text, 20));

		// THEN the long word, second in the phrase, is on the left of the short one
		const [letterI = 0, long = 0, short = 0, ...rest] = firstRowWidths(rgba);
		expect(rest).toHaveLength(1);
		expect(long).toBeGreaterThan(4 * short);
		expect(short).toBeGreaterThan(letterI);
	});

	it("should keep the order of the words around one too long for a line", async () => {
		// GIVEN a slide title of a short and a long Hebrew word, then a link that wraps by itself
		const job: PictureJob = {
			layout: layout("photo-bottom"),
			look: LOOK,
			fonts: FONTS,
			size: { width: 1080, height: 1350 },
			text: { title: "ב אבגדהוז https://www.example.com/morning-walks-guide חט" },
		};

		// WHEN it's drawn
		const png = decodePng(await Effect.runPromise(layers.drawer.draw(job)));

		// THEN the first line still runs from the right: the long word is on the left
		const [long = 0, short = 0, ...rest] = firstRowWidths(png.rgba);
		expect(rest).toEqual([]);
		expect(long).toBeGreaterThan(4 * short);
	});

	it("should box a wrapped Hebrew caption as wide as a wrapped English one", async () => {
		// GIVEN captions of two lines, one in each language, on a box
		const boxOf = async (words: ReadonlyArray<string>) => {
			const rgba = await Effect.runPromise(layers.at(captionOf(words, 0, "boxed"), 20));
			const inked = Array.from({ length: FRAME.width }, (_, x) => x).filter((x) => {
				for (let i = 4 * x + 3; i < rgba.length; i += 4 * FRAME.width) if (rgba[i]) return true;
				return false;
			});
			return [inked[0], inked.at(-1)];
		};

		// WHEN each is drawn
		const hebrew = await boxOf(["אבגדהוז", "חטיכלמנ", "סעפצקרש", "תאבגד"]);
		const english = await boxOf(["Abcdefghijk", "lmnopqrstuv", "wxyzabcdefg", "hijkl"]);

		// THEN their boxes start and end in the same places
		expect(hebrew).toEqual(english);
	});

	/** A highlighted caption of `words`, those after the first `spoken` said later. */
	const captionOf = (words: ReadonlyArray<string>, spoken: number, layoutName: string) => ({
		groups: [
			{
				start: 0,
				end: 2,
				text: words.join(" "),
				words: words.map((word, i) => ({ text: word, start: i < spoken ? 0 : 1.5, end: 2 })),
			},
		],
		hook: undefined,
		style: { ...DEFAULT_CAPTION_STYLE, highlight: true },
		look: LOOK,
		layout: layout(layoutName),
		fonts: FONTS,
	});

	it("should draw a caption whose transcript has an empty word, each word in its colour", async () => {
		// GIVEN "‹empty› Say ‹first› ‹second› ok", with the words up to the first Hebrew one spoken
		const text = captionOf(["", "Say", "שלום", "עולם", "ok"], 3, "bold-outline");

		// WHEN a frame before the second Hebrew word is drawn
		const rgba = await Effect.runPromise(layers.at(text, 20));

		// THEN the colours are the same as without the empty word
		expect(coloursAcross(rgba)).toEqual(["spoken", "waiting", "spoken", "waiting"]);
	});

	it("should leave no room for a line break at the end of a word", async () => {
		// GIVEN one Hebrew caption twice, the second time with a word that ends in a line break
		const at = (words: ReadonlyArray<string>) =>
			Effect.runPromise(layers.at(captionOf(words, 1, "bold-outline"), 20));

		// WHEN both are drawn
		const [plain, broken] = [await at(["שלום", "עולם"]), await at(["שלום\n", "עולם"])];

		// THEN they're the same picture
		expect(Buffer.from(plain).equals(broken)).toBe(true);
	});

	for (const layoutName of ["bold-outline", "boxed"]) {
		it(`should run a Hebrew phrase from the right inside English, in ${layoutName}`, async () => {
			// GIVEN "Say ‹first› ‹second› ok" with its first two words spoken. The shipped fonts have no
			// Hebrew, so Takumi draws boxes for it: their places are what counts.
			const text = captionOf(["Say", "שלום", "עולם", "ok"], 2, layoutName);

			// WHEN a frame before the third word is drawn
			const rgba = await Effect.runPromise(layers.at(text, 20));

			// THEN the phrase's second word, not spoken yet, is on the left of its first
			expect(coloursAcross(rgba)).toEqual(["spoken", "waiting", "spoken", "waiting"]);
		});
	}
});

describe("slide and cover layouts", () => {
	const drawer = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core"))).drawer;
	const text = {
		title: "Why morning walks change your whole day 🌅",
		body: "Twenty minutes of daylight before nine sets your body clock and lifts your mood.",
	};
	const cases: ReadonlyArray<{ readonly layout: string; readonly size: PictureJob["size"] }> = [
		{ layout: "photo-bottom", size: { width: 1080, height: 1350 } },
		{ layout: "photo-bottom", size: { width: 1080, height: 1920 } },
		{ layout: "photo-top", size: { width: 1080, height: 1440 } },
		{ layout: "text-only", size: { width: 1080, height: 1350 } },
		{ layout: "cover-hook", size: { width: 1080, height: 1920 } },
	];

	for (const { layout: name, size } of cases) {
		const reference = `${name}-${size.width}x${size.height}`;
		it(`should draw ${reference} as its reference picture`, async () => {
			// GIVEN a title and body over the grey stand-in for a photo
			const job: PictureJob = { layout: layout(name), look: LOOK, fonts: FONTS, text, size };

			// WHEN the slide is drawn
			const png = await Effect.runPromise(drawer.draw(job));

			// THEN it matches its reference
			matchesReference(reference, png);
		});
	}
});

describe("photos", () => {
	const drawer = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core"))).drawer;

	/** A 2160×1080 photo, red on its left half and blue on its right. */
	const twoColours = async (): Promise<Uint8Array> => {
		const half = (colour: string) => ({
			type: "container" as const,
			style: { width: 1080, height: 1080, backgroundColor: colour },
		});
		const png = await new Takumi().render(
			{
				type: "container",
				style: { display: "flex", width: 2160, height: 1080 },
				children: [half("#ff0000"), half("#0000ff")],
			},
			{ width: 2160, height: 1080, format: "png" },
		);
		return new Uint8Array(png);
	};

	/** The mean red and blue of a picture. */
	const meanColour = (png: Uint8Array) => {
		const { rgba } = decodePng(png);
		let red = 0;
		let blue = 0;
		for (let i = 0; i < rgba.length; i += 4) {
			red += rgba[i] ?? 0;
			blue += rgba[i + 2] ?? 0;
		}
		const pixels = rgba.length / 4;
		return { red: red / pixels, blue: blue / pixels };
	};

	it("should crop the photo around its position, with nothing else drawn", async () => {
		// GIVEN a wide photo, red on the left and blue on the right
		const bytes = await twoColours();
		const size = { width: 1080, height: 1350 };

		// WHEN it's drawn alone, cropped at its left edge and at its right edge
		const left = meanColour(
			await Effect.runPromise(drawer.drawPhoto({ bytes, position: { x: 0, y: 0.5 } }, size)),
		);
		const right = meanColour(
			await Effect.runPromise(drawer.drawPhoto({ bytes, position: { x: 1, y: 0.5 } }, size)),
		);

		// THEN the left crop is all red and the right one all blue
		expect(left.red).toBeGreaterThan(250);
		expect(left.blue).toBeLessThan(5);
		expect(right.blue).toBeGreaterThan(250);
		expect(right.red).toBeLessThan(5);
	});
});

describe("shipped layouts measured by Takumi", () => {
	const drawer = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core"))).drawer;

	for (const layout of SHIPPED_LAYOUTS) {
		it(`should hold the longest text in every script in ${layout.name}, at every size`, async () => {
			// GIVEN the layout, the shipped fonts and the sample texts layout check uses
			for (const size of sizesOf(layout.kind, SLIDE_SIZES)) {
				for (const sample of SAMPLE_TEXTS) {
					// WHEN Takumi lays each sample out and measures it
					const fits = await Effect.runPromise(
						drawer.measure({ layout, look: LOOK, fonts: FONTS, text: sample.text, size }),
					);

					// THEN no box takes more lines than it holds
					expect(
						fits.filter((fit) => fit.overflow > 0),
						`${size.width}×${size.height} ${sample.script}`,
					).toEqual([]);
				}
			}
		});
	}

	it("should count the lines a long title wraps to, not one per word", async () => {
		// GIVEN a title box of one line and a title that needs three at its size
		const base = layout("photo-bottom");
		const oneLine: Layout = {
			...base,
			stacks: base.stacks.map((stack) => ({
				...stack,
				boxes: stack.boxes.map((box) => ({ ...box, maxLines: 1 })),
			})),
		};

		// WHEN it's measured
		const fits = await Effect.runPromise(
			drawer.measure({
				layout: oneLine,
				look: LOOK,
				fonts: FONTS,
				text: { title: "Why morning walks make every hour of work more focused" },
				size: { width: 1080, height: 1350 },
			}),
		);

		// THEN it takes more than one line, and overflows by more than a line
		const title = fits.find((fit) => fit.role === "title");
		expect(title?.lines).toBeGreaterThan(1);
		expect(title?.overflow).toBeGreaterThan(0.9 * 80);
	});
});
