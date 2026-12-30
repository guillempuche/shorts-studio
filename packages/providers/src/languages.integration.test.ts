// Captions in five languages, and Arabic with an English name, drawn by libass and by Takumi from
// the same font file in the brand's fonts/: what each renderer gets wrong is recorded in
// docs/research/text-rendering.md. Uses a font that covers every sample (macOS's Arial Unicode);
// skipped where there's none.
// pnpm test:integration. LANGUAGE_FRAMES_DIR=<folder> keeps one frame of each, to look at.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { withEnv } from "@shorts-studio/manifest";
import { tempDir } from "@shorts-studio/manifest/test";
import { Renderer } from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { ffmpegRendererLayer } from "./ffmpeg.ts";
import { makeTextLayers } from "./takumi.ts";
import { providerContext } from "./test/context.ts";
import { realDraftText } from "./test/draft-text.ts";

const FONT_FILE = "/Library/Fonts/Arial Unicode.ttf";
const FAMILY = "Arial Unicode MS";

/** Each language's caption, as transcript words. */
const SAMPLES: Readonly<Record<string, ReadonlyArray<string>>> = {
	catalan: ["L·lums", "del", "col·legi,", "perquè", "així"],
	spanish: ["¿Qué", "tal?", "¡Olé,", "niño!"],
	arabic: ["مرحبا", "بالعالم", "الجميل"],
	arabicWithEnglish: ["أحب", "New", "York", "كثيرا"],
	hindi: ["नमस्ते", "दुनिया", "क्षत्रिय"],
	japanese: ["こんにちは", "世界、", "日本語"],
};

/** Languages read right to left, whose first words belong on the right. */
const RIGHT_TO_LEFT: ReadonlySet<string> = new Set(["arabic", "arabicWithEnglish"]);

/** The mean x of the spoken (yellow) and unspoken (white) letters in a PNG of the caption. */
const wordsX = (png: Buffer): { readonly spoken: number; readonly unspoken: number } => {
	const rgba = execFileSync(
		"ffmpeg",
		["-v", "error", "-i", "-", "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
		{ input: png, maxBuffer: 64 * 1024 * 1024 },
	);
	const sums = { spoken: { x: 0, n: 0 }, unspoken: { x: 0, n: 0 } };
	for (let i = 0; i < rgba.length; i += 4) {
		const [r, g, b] = [rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0];
		const kind =
			r > 200 && g > 200 ? (b < 80 ? "spoken" : b > 200 ? "unspoken" : undefined) : undefined;
		if (kind === undefined) continue;
		sums[kind].x += (i / 4) % 1080;
		sums[kind].n += 1;
	}
	return {
		spoken: sums.spoken.x / sums.spoken.n,
		unspoken: sums.unspoken.x / sums.unspoken.n,
	};
};

/** Renders `words` as one highlighted caption, half spoken; returns frame 10's caption rows. */
const drawCaption = async (
	text: "ass" | "takumi",
	words: ReadonlyArray<string>,
	dir: string,
	logged: Array<string>,
) => {
	const ctx = providerContext({
		config: { render: { text } },
		brand: { look: { fonts: { captions: FAMILY } } },
		paths: {
			data: join(dir, "data"),
			posts: join(dir, "posts"),
			cache: join(dir, "cache"),
			downloads: join(dir, "downloads"),
		},
	});
	const draftText = await realDraftText(ctx, {
		groups: [
			{
				start: 0,
				end: 0.5,
				text: words.join(" "),
				// Half the words are spoken by frame 10.
				words: words.map((word, i) => ({
					text: word,
					start: i < words.length / 2 ? 0 : 0.45,
					end: 0.5,
				})),
			},
		],
		highlight: true,
	});
	const layers = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core")));
	logged.push(
		...(await Effect.runPromise(
			layers.drawer.missingLetters(words.join(" "), draftText.fonts, "captions"),
		)),
	);
	const renderer = await Effect.runPromise(
		Effect.gen(function* () {
			return yield* Renderer;
		}).pipe(Effect.provide(withEnv(ffmpegRendererLayer, ctx))),
	);
	const output = `${text}.mp4`;
	await Effect.runPromise(
		renderer.render({
			cwd: dir,
			beats: [
				{ start: 0, end: 0.5, image: "still.png", motion: { type: "hold", ratePctPerSec: 0 } },
			],
			audio: undefined,
			text: draftText,
			output,
		}),
	);
	return execFileSync(
		"ffmpeg",
		[
			"-v",
			"error",
			"-i",
			join(dir, output),
			"-vf",
			"select=eq(n\\,10),crop=1080:300:0:900",
			"-frames:v",
			"1",
			"-f",
			"image2",
			"-c:v",
			"png",
			"-",
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
};

describe.skipIf(!existsSync(FONT_FILE))("captions in each language", () => {
	for (const [language, words] of Object.entries(SAMPLES)) {
		it(`should draw ${language} with every character, in both renderers`, async () => {
			// GIVEN a fonts folder with a font that covers the language, and a plain background
			const dir = tempDir();
			mkdirSync(join(dir, "data", "fonts"), { recursive: true });
			copyFileSync(FONT_FILE, join(dir, "data", "fonts", "font.ttf"));
			execFileSync("ffmpeg", [
				"-v",
				"error",
				"-f",
				"lavfi",
				"-i",
				"color=c=0x4a6a8a:s=1344x2400",
				"-frames:v",
				"1",
				join(dir, "still.png"),
			]);

			// WHEN libass and Takumi each draw the caption
			const logged: Array<string> = [];
			const ass = await drawCaption("ass", words, dir, logged);
			const takumi = await drawCaption("takumi", words, dir, logged);

			// THEN the font file has a glyph for every character
			expect(logged).toEqual([]);
			// AND Takumi puts the spoken words where reading starts: right for Arabic, else left.
			// libass does too, except for highlighted right-to-left captions, whose karaoke tags
			// break its right-to-left run (docs/research/text-rendering.md).
			const { spoken, unspoken } = wordsX(takumi);
			if (RIGHT_TO_LEFT.has(language)) expect(spoken).toBeGreaterThan(unspoken);
			else expect(spoken).toBeLessThan(unspoken);
			if (!RIGHT_TO_LEFT.has(language)) {
				const libass = wordsX(ass);
				expect(libass.spoken).toBeLessThan(libass.unspoken);
			}
			const keep = process.env["LANGUAGE_FRAMES_DIR"];
			if (keep !== undefined) {
				mkdirSync(keep, { recursive: true });
				const { writeFileSync } = await import("node:fs");
				writeFileSync(join(keep, `${language}-ass.png`), ass);
				writeFileSync(join(keep, `${language}-takumi.png`), takumi);
			}
		});
	}
});
