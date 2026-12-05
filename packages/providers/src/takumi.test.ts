import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShortsError } from "@shorts-studio/domain/errors";
import type { DraftText } from "@shorts-studio/usecases/ports";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { Effect, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { makeTextLayers, TAKUMI_VERSION } from "./takumi.ts";
import { textBand } from "./takumi-layout.ts";
import { providerContext } from "./test/context.ts";
import { fakeTakumi, missingTakumi } from "./test/takumi.ts";

const text: DraftText = {
	groups: [{ start: 0, end: 1, text: "Hello", words: [{ text: "Hello", start: 0, end: 0.5 }] }],
	style: { font: "Arial", fontSize: 80, highlight: false },
	hook: undefined,
};

/** The service over a context with these caption settings, logging into `logged`. */
const layersWith = (
	load: ReturnType<typeof fakeTakumi>["load"],
	captions: { readonly font?: string; readonly fontsDir?: string } = {},
	logged: Array<string> = [],
) =>
	Effect.runSync(
		makeTextLayers(
			providerContext({ config: { captions }, log: (line) => logged.push(line) }),
			load,
		),
	);

const failureOf = <A>(effect: Effect.Effect<A, ShortsError>) =>
	Effect.runPromise(Effect.flip(effect));

/** A folder holding font files with these names. */
const fontsFolder = (...names: ReadonlyArray<string>): string => {
	const dir = join(tempDir(), "fonts");
	mkdirSync(dir);
	for (const name of names) writeFileSync(join(dir, name), `bytes of ${name}`);
	return dir;
};

describe("TextLayers", () => {
	it("should name the Takumi version package.json pins, without loading Takumi", () => {
		// GIVEN the providers' package.json
		const pinned = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"))
			.dependencies["@takumi-rs/core"];

		// WHEN the version is read on a machine without Takumi
		const layers = layersWith(missingTakumi);

		// THEN it's that exact version, with the layout's
		expect(TAKUMI_VERSION).toBe(pinned);
		expect(layers.version).toBe(`takumi-${pinned}+bold-outline-1`);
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
		const band = textBand(text.style);
		expect(frames).toHaveLength(45);
		expect(frames.every((frame) => frame.length === 1080 * band.height * 4)).toBe(true);
	});

	it("should register every font in captions.fontsDir, in name order", async () => {
		// GIVEN a fonts folder with two fonts and a file that isn't one
		const takumi = fakeTakumi();
		const dir = fontsFolder("b.otf", "a.ttf", "notes.txt");
		const layers = layersWith(takumi.load, { fontsDir: dir });

		// WHEN frames are drawn
		await Effect.runPromise(Stream.runDrain(layers.frames(text, 1)));

		// THEN both fonts were registered, a.ttf first, and not the text file
		expect(takumi.registered.map((bytes) => Buffer.from(bytes).toString())).toEqual([
			"bytes of a.ttf",
			"bytes of b.otf",
		]);
	});

	it("should refuse a fonts folder with no font, rather than draw in another font", async () => {
		// GIVEN captions.fontsDir pointing at a folder with no font file
		const layers = layersWith(fakeTakumi().load, { fontsDir: fontsFolder("readme.txt") });

		// WHEN frames are drawn
		const error = await failureOf(Stream.runDrain(layers.frames(text, 1)));

		// THEN it's a missing tool that names the setting
		expect(error.code).toBe("missing-tool");
		expect(error.message).toContain("captions.fontsDir");
	});

	it("should refuse a caption font that isn't among the folder's fonts", async () => {
		// GIVEN a fonts folder whose font is Inter, and captions.font Arial
		const takumi = fakeTakumi({ family: "Inter" });
		const layers = layersWith(takumi.load, { fontsDir: fontsFolder("inter.ttf"), font: "Arial" });

		// WHEN frames are drawn
		const error = await failureOf(Stream.runDrain(layers.frames(text, 1)));

		// THEN it says which families there are
		expect(error.code).toBe("missing-tool");
		expect(error.message).toContain("Inter");
	});

	it("should change the fonts hash when a font file changes", async () => {
		// GIVEN a fonts folder
		const dir = fontsFolder("a.ttf");
		const layers = layersWith(fakeTakumi().load, { fontsDir: dir });
		const before = await Effect.runPromise(layers.fontsHash);

		// WHEN the font file is replaced
		writeFileSync(join(dir, "a.ttf"), "other bytes, other size");

		// THEN the hash changes
		expect(await Effect.runPromise(layers.fontsHash)).not.toBe(before);
	});

	it("should say once which characters no font draws", async () => {
		// GIVEN fonts that can't draw an emoji in the captions
		const logged: Array<string> = [];
		const layers = layersWith(fakeTakumi({ missing: ["🔥"] }).load, {}, logged);

		// WHEN frames are drawn
		await Effect.runPromise(Stream.runDrain(layers.frames(text, 30)));

		// THEN one line names it and the fix
		expect(logged).toHaveLength(1);
		expect(logged[0]).toContain("🔥");
		expect(logged[0]).toContain("captions.fontsDir");
	});
});

describe("textBand", () => {
	it("should keep its top and height even, and grow upward for a larger caption font", () => {
		// GIVEN the default caption size and a much larger one
		const normal = textBand(text.style);
		const large = textBand({ ...text.style, fontSize: 200 });

		// THEN both are even for 4:2:0 blending, and the larger reaches higher
		for (const band of [normal, large]) {
			expect(band.top % 2).toBe(0);
			expect(band.height % 2).toBe(0);
		}
		expect(large.top).toBeLessThanOrEqual(normal.top);
		expect(large.top + large.height).toBe(normal.top + normal.height);
	});
});
