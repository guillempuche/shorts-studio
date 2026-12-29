import { readFileSync } from "node:fs";
import { DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { type Layout, SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { hashOf } from "@shorts-studio/kernel";
import type { DraftText, PictureJob, TextFonts } from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { withBreaks } from "./long-words.ts";
import { readShippedFonts } from "./shipped-fonts.ts";
import { makeTextLayers } from "./takumi.ts";
import { decodePng } from "./test/png.ts";

/** `word`'s parts, as it may break. */
const partsOf = (word: string): ReadonlyArray<string> => withBreaks(word).split("\u200B");

describe("withBreaks", () => {
	it("should break a link after its separators and before its dots", () => {
		// GIVEN a link
		// WHEN it's split where it may break
		// THEN no part ends in a dot, so a line never reads as a whole other address
		expect(partsOf("https://www.example.com/morning-walks?day=1")).toEqual([
			"https://",
			"www",
			".example",
			".com/",
			"morning-",
			"walks?",
			"day=",
			"1",
		]);
	});

	it("should break a hashtag between its words", () => {
		// GIVEN a hashtag with a capital on each word
		// WHEN it's split where it may break
		// THEN each word is a part, the sign with the first
		expect(partsOf("#MorningWalksInCádiz")).toEqual(["#Morning", "Walks", "In", "Cádiz"]);
	});

	it("should break after a separator that follows a vowel sign or an accent of its own", () => {
		// GIVEN a Hindi hashtag, whose words end in vowel signs, and a word with a separate accent
		// WHEN each is split where it may break
		// THEN the signs count as part of their letters
		expect(partsOf("#सर्दी_की_खुशी")).toEqual(["#सर्दी_", "की_", "खुशी"]);
		expect(partsOf("#Cafe\u0301Walks")).toEqual(["#Cafe\u0301", "Walks"]);
	});

	it("should break a web address with escaped letters before each escape", () => {
		// GIVEN the end of a web address in Hebrew
		// WHEN it's split where it may break
		// THEN no escape is cut in two
		expect(partsOf("wiki/%D7%94%D7")).toEqual(["wiki/%D7", "%94", "%D7"]);
	});

	for (const { what, word } of [
		{ what: "a plain word and its last mark", word: "Geschwindigkeitsbegrenzung!" },
		{ what: "the dots after a word", word: "wait..." },
		{ what: "a handle's sign", word: "@morningwalksguide" },
		{ what: "a hashtag's sign", word: "#Selbstbewusstsein" },
		{ what: "a phone number's sign", word: "+34600123456789" },
		{ what: "a price", word: "$1,250,000.50" },
		{ what: "a time", word: "12:30" },
		{ what: "a single small letter", word: "iPhone" },
		{ what: "a percentage", word: "50%" },
	]) {
		it(`should keep ${what} with the rest`, () => {
			// GIVEN a word whose marks belong with what's beside them
			// WHEN it's split where it may break
			// THEN it stays in one part
			expect(partsOf(word)).toEqual([word]);
		});
	}
});

const files = readShippedFonts().fonts.map((font) => ({ ...font, bytes: readFileSync(font.file) }));
const chain = ["Inter", "Noto Color Emoji"];
const FONTS: TextFonts = {
	files,
	chains: { captions: chain, titles: chain, body: chain },
	assFamily: "Inter",
	hash: hashOf(files.map((font) => font.hash)),
};
const LOOK = resolveLook(undefined);
const WIDTH = 1080;
const LINK = "https://www.example.com/morning-walks-guide";
const GERMAN = "Geschwindigkeitsbegrenzung";
const NOWHERE = "a".repeat(50);

const layout = (name: string): Layout => SHIPPED_LAYOUTS.find((l) => l.name === name) as Layout;

const slide = (name: string, title: string): PictureJob => ({
	layout: layout(name),
	look: LOOK,
	fonts: FONTS,
	size: { width: WIDTH, height: 1350 },
	text: { title },
});

describe("a word wider than its box", () => {
	const layers = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core")));

	const titleFit = async (name: string, title: string) => {
		const fits = await Effect.runPromise(layers.drawer.measure(slide(name, title)));
		return fits.find((fit) => fit.role === "title");
	};

	/** The first and last columns of `rgba` that `isInk` finds a pixel in. */
	const inkedColumns = (rgba: Uint8Array, isInk: (at: number) => boolean) => {
		let [first, last] = [WIDTH, -1];
		for (let at = 0; at < rgba.length; at += 4) {
			if (!isInk(at)) continue;
			const x = (at / 4) % WIDTH;
			first = Math.min(first, x);
			last = Math.max(last, x);
		}
		return { first, last };
	};

	const whiteOn = (rgba: Uint8Array) => (at: number) =>
		[0, 1, 2].every((channel) => (rgba[at + channel] ?? 0) > 230);

	for (const { what, title } of [
		{ what: "a link", title: `Morning guide: ${LINK}` },
		{ what: "a link in Hebrew", title: `אבגד הוזח ${LINK} טיכל` },
		{ what: "a long word", title: `Die ${GERMAN} heute` },
		{ what: "a word with nowhere to break", title: NOWHERE },
	]) {
		for (const name of ["photo-bottom", "cover-hook"]) {
			it(`should keep ${what} inside its box on ${name}`, async () => {
				// GIVEN a title with a word wider than its box, 80 px from each side
				// WHEN the picture is drawn
				const { rgba } = decodePng(await Effect.runPromise(layers.drawer.draw(slide(name, title))));

				// THEN no letter lies past either side of the box
				const { first, last } = inkedColumns(rgba, whiteOn(rgba));
				expect(first).toBeGreaterThanOrEqual(80);
				expect(last).toBeLessThan(WIDTH - 80);
			});
		}
	}

	for (const name of ["bold-outline", "boxed"]) {
		for (const { what, words } of [
			{ what: "a link", words: ["See", LINK] },
			{ what: "a word with nowhere to break", words: [NOWHERE] },
		]) {
			it(`should keep ${what} in a draft's caption and hook inside the frame, in ${name}`, async () => {
				// GIVEN a draft that shows the same words as its caption and its hook
				const text: DraftText = {
					groups: [
						{
							start: 0,
							end: 2,
							text: words.join(" "),
							words: words.map((word) => ({ text: word, start: 0, end: 2 })),
						},
					],
					hook: words.join(" "),
					style: DEFAULT_CAPTION_STYLE,
					look: LOOK,
					layout: layout(name),
					fonts: FONTS,
				};

				// WHEN a frame is drawn, both settled
				const rgba = await Effect.runPromise(layers.at(text, 20));

				// THEN nothing, outline and box included, comes near the frame's sides
				const { first, last } = inkedColumns(rgba, (at) => (rgba[at + 3] ?? 0) > 0);
				expect(first).toBeGreaterThan(40);
				expect(last).toBeLessThan(WIDTH - 40);
			});
		}
	}

	it("should say which word was too wide, and hold a broken link's lines", async () => {
		// GIVEN a title of three lines at most, with a link that would take three by itself
		// WHEN it's measured
		const fit = await titleFit("photo-bottom", `Morning guide: ${LINK}`);

		// THEN the link is named, not cut, and the smaller title fits its lines
		expect(fit).toMatchObject({ overflow: 0, wideWords: [{ text: LINK, cut: false }] });
		expect(fit?.lines).toBeLessThanOrEqual(3);
	});

	it("should shrink a title for a long word before cutting it", async () => {
		// GIVEN a title with a word 15% wider than its box
		// WHEN it's measured
		const fit = await titleFit("photo-bottom", GERMAN);

		// THEN it stays whole, on one line
		expect(fit).toMatchObject({ lines: 1, overflow: 0, wideWords: [{ text: GERMAN, cut: false }] });
	});

	it("should keep a word whole when slightly smaller text holds it", async () => {
		// GIVEN a link 5% wider than a slide's title box, which could also break
		const link = "example.com/walks/spring";
		const wide = (await titleFit("photo-bottom", link))?.wideWords[0];
		// At most 10% of the box's 920 px, which text at 90% makes up for.
		expect(wide?.over).toBeGreaterThan(20);
		expect(wide?.over).toBeLessThan(92);

		// WHEN it's measured
		const fit = await titleFit("photo-bottom", link);

		// THEN it takes one line, drawn at 95% or 90%
		expect(fit?.lines).toBe(1);
		expect(fit?.scale).toBeGreaterThanOrEqual(0.9);
		expect(fit?.scale).toBeLessThan(1);
	});

	it("should use the smallest size when a link never fits its lines", async () => {
		// GIVEN a link of 140 letters, in a title of three lines at most
		const link = `https://example.com/${"morning-walks/".repeat(9)}`;

		// WHEN it's measured
		const fit = await titleFit("photo-bottom", link);

		// THEN it overflows as little as it can
		expect(fit?.scale).toBe(0.75);
		expect(fit?.overflow).toBeGreaterThan(0);
	});

	it("should keep the first sign of a right-to-left hashtag at its right end", async () => {
		// GIVEN a Hebrew hashtag that takes two lines, and the same one starting with a letter
		const words = "הליכות_בוקר_שינו_לי_את_החיים_שלי";
		const drawn = async (title: string) => {
			const { rgba } = decodePng(
				await Effect.runPromise(layers.drawer.draw(slide("photo-bottom", title))),
			);
			return rgba;
		};
		const [tagged, plain] = [await drawn(`#${words}`), await drawn(words)];

		// WHEN the first line of each is compared, both centred, by the pixels at its left end
		const [rows, columns] = [60, 40];
		const firstLine = (rgba: Uint8Array) => {
			const top = Math.floor(
				rgba.findIndex((_, at) => at % 4 === 0 && whiteOn(rgba)(at)) / 4 / WIDTH,
			);
			const line = rgba.slice(top * WIDTH * 4, (top + rows) * WIDTH * 4);
			return { line, ...inkedColumns(line, whiteOn(line)) };
		};
		const [withSign, without] = [firstLine(tagged), firstLine(plain)];

		// THEN the sign's own shape, crossed by two bars, is at the right end: the left ends look alike
		const leftEnd = ({ line, first }: ReturnType<typeof firstLine>) =>
			Array.from({ length: rows * columns }, (_, i) =>
				whiteOn(line)((Math.floor(i / columns) * WIDTH + first + (i % columns)) * 4),
			);
		expect(leftEnd(withSign)).toEqual(leftEnd(without));
	});

	it("should name the words Takumi wraps by itself", async () => {
		// GIVEN a Japanese sentence and a word with hyphens, each wider than its box, beside a short one
		const japanese = "朝の散歩はとても気持ちがいいので毎日続けています";
		const hyphens = "well-known-and-much-loved-morning-walks";

		// WHEN they're measured
		const fit = await titleFit("photo-bottom", `Oh ${japanese} ${hyphens}`);

		// THEN they're listed apart from the words that need fitting
		expect(fit).toMatchObject({ wideWords: [], wrappedWords: [japanese, hyphens], scale: 1 });
	});

	it("should measure a transcript's word as it's drawn, spaces included", async () => {
		// GIVEN a caption of one word that holds no-break spaces, wider than its box
		const word = "Geschwindigkeit\u00a0begrenzung\u00a0heute";
		const job: PictureJob = {
			...slide("bold-outline", ""),
			text: { caption: [word] },
			size: { width: WIDTH, height: 1920 },
		};

		// WHEN it's measured
		const fits = await Effect.runPromise(layers.drawer.measure(job));

		// THEN the whole word is too wide, not three that fit
		const caption = fits.find((fit) => fit.role === "caption");
		expect(caption?.wideWords).toMatchObject([{ text: word }]);
	});

	it("should say a word with nowhere to break was cut", async () => {
		// GIVEN a title with a word of 50 letters
		// WHEN it's measured
		const fit = await titleFit("photo-bottom", `Oh ${NOWHERE}`);

		// THEN the word is named as cut
		expect(fit?.wideWords).toMatchObject([{ text: NOWHERE, cut: true }]);
	});

	it("should draw a price slightly too wide whole, a little smaller", async () => {
		// GIVEN a cover's price a little wider than its box
		// WHEN it's measured
		const fit = await titleFit("cover-hook", "$1,250,000,000.50");

		// THEN it stays on one line
		expect(fit).toMatchObject({ lines: 1, scale: 0.9, wideWords: [{ cut: false }] });
	});

	it("should give no width for a word Takumi wraps by itself, which it can't measure", async () => {
		// GIVEN a link with hyphens, where Takumi starts a new line unasked, and one without
		const links = [`${LINK}?ref=summer2026`, "https://www.example.com/morning/walks/guide"];

		// WHEN each is measured
		const [wrapped, whole] = await Promise.all(links.map((link) => titleFit("photo-bottom", link)));

		// THEN only the one on a single line says by how much it's too wide
		expect(wrapped?.wideWords).toHaveLength(1);
		expect(wrapped?.wideWords[0]).not.toHaveProperty("over");
		expect(whole?.wideWords[0]?.over).toBeGreaterThan(0);
	});

	it("should find nothing too wide in words that fit, however they break", async () => {
		// GIVEN long words that fit, Japanese without spaces, and a word that breaks at its hyphens
		for (const title of [
			"Internationalisation of everything",
			"朝の散歩はとても気持ちがいいので毎日続けています",
			"well-known-and-much-loved-morning-walks",
		]) {
			// WHEN each is measured
			const fit = await titleFit("photo-bottom", title);

			// THEN no word is named: it's drawn as it always was
			expect(fit?.wideWords, title).toEqual([]);
		}
	});

	it("should measure a caption at the size it's drawn at", async () => {
		// GIVEN a word that just fits a draft's caption, and wouldn't at libass's larger font size
		const job: PictureJob = {
			...slide("bold-outline", ""),
			text: { caption: "Internationalisationsmm" },
			size: { width: WIDTH, height: 1920 },
		};

		// WHEN it's measured
		const fits = await Effect.runPromise(layers.drawer.measure(job));

		// THEN it isn't too wide
		expect(fits.find((fit) => fit.role === "caption")).toMatchObject({ lines: 1, wideWords: [] });
	});

	it("should measure captions and hooks in the captions' font, whatever font their box names", async () => {
		// GIVEN a caption layout whose boxes name the titles' font, and titles in another font
		const plain = layout("bold-outline");
		const named: Layout = {
			...plain,
			stacks: plain.stacks.map((stack) => ({
				...stack,
				boxes: stack.boxes.map((box) => ({ ...box, font: "titles" as const })),
			})),
		};
		const job: PictureJob = {
			layout: plain,
			look: LOOK,
			fonts: { ...FONTS, chains: { ...FONTS.chains, titles: ["Noto Color Emoji"] } },
			text: { caption: "Internationalisationsmm", hook: "1234567890 1234567890" },
			size: { width: WIDTH, height: 1920 },
		};

		// WHEN the same words are measured in each
		const [asNamed, asDrawn] = await Promise.all(
			[named, plain].map((each) =>
				Effect.runPromise(layers.drawer.measure({ ...job, layout: each })),
			),
		);

		// THEN they measure the same, as a draft draws them
		expect(asNamed).toEqual(asDrawn);
	});

	it("should centre each line of a broken word", async () => {
		// GIVEN a cover whose hook is a link that takes several lines of different lengths
		// WHEN it's drawn
		const { rgba } = decodePng(
			await Effect.runPromise(layers.drawer.draw(slide("cover-hook", LINK))),
		);

		// THEN the middle of every line is the picture's
		const isInk = whiteOn(rgba);
		const rowHasInk = Array.from({ length: rgba.length / 4 / WIDTH }, (_, y) =>
			Array.from({ length: WIDTH }, (_, x) => x).some((x) => isInk((y * WIDTH + x) * 4)),
		);
		const lineTops = rowHasInk.flatMap((ink, y) => (ink && !rowHasInk[y - 1] ? [y] : []));
		expect(lineTops.length).toBeGreaterThan(2);
		for (const top of lineTops) {
			const bottom = rowHasInk.indexOf(false, top);
			const { first, last } = inkedColumns(
				rgba.subarray(top * WIDTH * 4, bottom * WIDTH * 4),
				(at) => isInk(at + top * WIDTH * 4),
			);
			expect(Math.abs((first + last) / 2 - WIDTH / 2), `line at ${top}`).toBeLessThan(12);
		}
	});
});
