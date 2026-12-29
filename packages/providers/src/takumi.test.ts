import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Layout, SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import type { ShortsError } from "@shorts-studio/kernel";
import type { PictureJob } from "@shorts-studio/usecases/render/ports";
import { draftTextWith, shippedTextFonts } from "@shorts-studio/usecases/test/fonts";
import { Effect, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { makeTextLayers, TAKUMI_VERSION } from "./takumi.ts";
import { captionBand } from "./takumi-layout.ts";
import { fakeTakumi, missingTakumi } from "./test/takumi.ts";

const text = draftTextWith({
	groups: [{ start: 0, end: 1, text: "Hello", words: [{ text: "Hello", start: 0, end: 0.5 }] }],
	hook: undefined,
});

const layersWith = (load: ReturnType<typeof fakeTakumi>["load"]) =>
	Effect.runSync(makeTextLayers(load));

const failureOf = <A>(effect: Effect.Effect<A, ShortsError>) =>
	Effect.runPromise(Effect.flip(effect));

const layout = (name: string): Layout => SHIPPED_LAYOUTS.find((l) => l.name === name) as Layout;

describe("TextLayers", () => {
	it("should name the Takumi version package.json pins, without loading Takumi", () => {
		// GIVEN the providers' package.json
		const pinned = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"))
			.dependencies["@takumi-rs/core"];

		// WHEN the version is read on a machine without Takumi
		const layers = layersWith(missingTakumi);

		// THEN it's that exact version, with the box styles'
		expect(TAKUMI_VERSION).toBe(pinned);
		expect(layers.version).toBe(`takumi-${pinned}+layouts-1`);
	});

	it("should fail as a missing tool, naming the fix, when Takumi doesn't load", async () => {
		// GIVEN no Takumi build for this machine
		const layers = layersWith(missingTakumi);

		// WHEN frames are drawn
		const error = await failureOf(Stream.runDrain(layers.frames(text, 30)));

		// THEN it's a missing tool, and the fix is to use ASS
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain('"ass"');
	});

	it("should give exactly the frames asked for, each the size of the band", async () => {
		// GIVEN Takumi
		const layers = layersWith(fakeTakumi().load);

		// WHEN 45 frames of a 30-frame caption are drawn
		const frames = await Effect.runPromise(Stream.runCollect(layers.frames(text, 45)));

		// THEN there are 45, each one band of RGBA
		const band = captionBand(text.layout, text.style);
		expect(frames).toHaveLength(45);
		expect(frames.every((frame) => frame.length === 1080 * band.height * 4)).toBe(true);
	});

	it("should register the job's font files once per set, and again when the set changes", async () => {
		// GIVEN Takumi and a draft's fonts
		const takumi = fakeTakumi();
		const layers = layersWith(takumi.load);

		// WHEN two drafts with the same fonts are drawn, then one with another set
		await Effect.runPromise(Stream.runDrain(layers.frames(text, 1)));
		await Effect.runPromise(Stream.runDrain(layers.frames(text, 1)));
		const files = text.fonts.files.length;
		const other = {
			...text,
			fonts: { ...text.fonts, files: text.fonts.files.slice(1), hash: "other" },
		};
		await Effect.runPromise(Stream.runDrain(layers.frames(other, 1)));

		// THEN the first set's bytes were registered once, then the second set's
		expect(takumi.registered).toHaveLength(files + files - 1);
		expect(takumi.registered[0]).toBe(text.fonts.files[0]?.bytes);
	});

	it("should fail the drawing when a picture comes back the wrong size", async () => {
		// GIVEN a Takumi whose pictures are a byte short
		const layers = layersWith(fakeTakumi({ wrongSize: true }).load);

		// WHEN frames are drawn
		const error = await failureOf(Stream.runDrain(layers.frames(text, 30)));

		// THEN it fails, rather than shift every later frame
		expect(error.code).toBe("failed");
	});
});

describe("LayoutDrawer", () => {
	const job = (name: string, maxLines?: number): PictureJob => {
		const base = layout(name);
		return {
			layout:
				maxLines === undefined
					? base
					: {
							...base,
							stacks: base.stacks.map((stack) => ({
								...stack,
								boxes: stack.boxes.map((box) => ({ ...box, maxLines })),
							})),
						},
			look: resolveLook(undefined),
			fonts: shippedTextFonts(),
			text: { title: "A title", body: "Some body text" },
			size: { width: 1080, height: 1350 },
		};
	};

	/** One line of photo-bottom's title: the line height, times the title box's size, times the look's. */
	const TITLE_LINE = 1.2 * 0.9 * 80;

	it("should count a line per row of words, however many words are on it", async () => {
		// GIVEN a title box of one line, and words Takumi lays out over three rows
		const words = [0, 0, 1, 2, 2].map((row) => ({ top: row * TITLE_LINE, height: TITLE_LINE }));
		const drawer = layersWith(fakeTakumi({ words }).load).drawer;

		// WHEN the slide is measured
		const fits = await Effect.runPromise(drawer.measure(job("photo-bottom", 1)));

		// THEN the title takes 3 lines, two more than it holds
		const title = fits.find((fit) => fit.role === "title");
		expect(title).toMatchObject({ lines: 3, overflow: Math.ceil(2 * TITLE_LINE) });
	});

	it("should count the lines a text without spaces wraps to", async () => {
		// GIVEN one word three lines tall, as Takumi lays out Japanese
		const words = [{ top: 0, height: 3 * TITLE_LINE }];
		const drawer = layersWith(fakeTakumi({ words }).load).drawer;

		// WHEN the slide is measured
		const fits = await Effect.runPromise(drawer.measure(job("photo-bottom", 1)));

		// THEN the title takes 3 lines
		expect(fits.find((fit) => fit.role === "title")?.lines).toBe(3);
	});

	it("should fail rather than draw right-to-left text with words missing", async () => {
		// GIVEN an Arabic title of two words, and a Takumi that measures only one
		const words = [{ top: 0, height: 80 }];
		const drawer = layersWith(fakeTakumi({ words }).load).drawer;

		// WHEN the slide is drawn
		const arabic = { ...job("photo-bottom"), text: { title: "مرحبا بالعالم" } };
		const error = await failureOf(drawer.draw(arabic));

		// THEN it fails, saying how many words it found
		expect(error.code).toBe("failed");
		expect(error.message).toContain("1 of 2 words");
	});

	it("should draw right-to-left text whose words include a lone no-break space", async () => {
		// GIVEN an Arabic caption with an empty word, which Takumi lays out no box for, and a lone
		// no-break space, which it does
		const words = ["مرحبا", "", "\u00A0"];
		const fake = fakeTakumi({ words: [0, 0].map((top) => ({ top, height: 80 })) });
		const text = draftTextWith({
			groups: [
				{
					start: 0,
					end: 2,
					text: words.join(" "),
					words: words.map((word) => ({ text: word, start: 0, end: 2 })),
				},
			],
			hook: undefined,
		});

		// WHEN a frame is drawn
		await Effect.runPromise(layersWith(fake.load).at(text, 20));

		// THEN the caption is drawn, no word counted as lost
		expect(fake.drawn.count).toBe(1);
	});

	it("should report nothing over for text within its lines", async () => {
		// GIVEN text on one line, in boxes of several
		const drawer = layersWith(fakeTakumi({ words: [{ top: 0, height: TITLE_LINE }] }).load).drawer;

		// WHEN the slide is measured
		const fits = await Effect.runPromise(drawer.measure(job("photo-bottom")));

		// THEN the title takes its one line, with nothing over
		expect(fits.find((fit) => fit.role === "title")).toEqual({
			role: "title",
			lines: 1,
			overflow: 0,
			scale: 1,
			wideWords: [],
			wrappedWords: [],
		});
	});

	it("should name each letter no font has, once", async () => {
		// GIVEN fonts that can't draw two letters, reported twice
		const drawer = layersWith(fakeTakumi({ missing: ["日", "本", "日"] }).load).drawer;

		// WHEN the missing letters are asked for
		const missing = await Effect.runPromise(
			drawer.missingLetters("日本 hello", shippedTextFonts(), "captions"),
		);

		// THEN each is named once
		expect(missing).toEqual(["日", "本"]);
	});
});

describe("captionBand", () => {
	it("should keep its top and height even, and grow upward for a larger caption font", () => {
		// GIVEN the default caption size and a much larger one
		const normal = captionBand(text.layout, text.style);
		const large = captionBand(text.layout, { ...text.style, fontSize: 160 });

		// THEN both are even for 4:2:0 blending, and the larger reaches higher
		for (const band of [normal, large]) {
			expect(band.top % 2).toBe(0);
			expect(band.height % 2).toBe(0);
		}
		expect(large.top).toBeLessThanOrEqual(normal.top);
		expect(large.top + large.height).toBe(normal.top + normal.height);
	});

	it("should make room for boxed captions' padding", () => {
		// GIVEN bold-outline and boxed at the same size
		// WHEN their bands are worked out
		// THEN boxed reaches at least as high
		expect(captionBand(layout("boxed"), text.style).top).toBeLessThanOrEqual(
			captionBand(layout("bold-outline"), text.style).top,
		);
	});
});
