// Takumi (HTML-like layouts to pictures, in Rust, no browser) draws a draft's captions and hook as
// raw RGBA frames of the text band, for ffmpeg to blend over the beats.
//
// The native module loads only when text is drawn or `doctor` checks it, so a machine without a
// Takumi build still renders with ASS, and reading a draft's look never starts it.

import { DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { FRAME } from "@shorts-studio/domain/direction";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import {
	type TextFrame,
	type TextRun,
	textRuns,
	textTimeline,
} from "@shorts-studio/domain/text-timeline";
import type { DraftText } from "@shorts-studio/usecases/ports";
import { Context, Effect, Layer, Schedule, Stream } from "effect";
import { ProviderEnv } from "./env.ts";
import { emPerAssSize, type FontChain, fontChain } from "./fonts.ts";
import type { ProviderContext } from "./node.ts";
import {
	ARIAL_EM_PER_ASS_SIZE,
	LAYOUT_VERSION,
	type LayoutFonts,
	type TextBand,
	textBand,
	textLayout,
} from "./takumi-layout.ts";

/** The exact version in package.json (a test keeps them equal); part of every draft's look. */
export const TAKUMI_VERSION = "2.22.1";

export type TakumiModule = typeof import("@takumi-rs/core");
type Engine = InstanceType<TakumiModule["Renderer"]>;

export const MISSING_TAKUMI_FIX =
	'Set render.text to "ass" in config.json, or unset SHORTS_RENDER_TEXT.';

const missingTakumi = (why: string): ShortsError =>
	fail(
		"missing-tool",
		`Takumi doesn't load on this machine (${why}), so render.text "takumi" can't draw text.`,
		MISSING_TAKUMI_FIX,
	);

const messageOf = (cause: unknown): string =>
	cause instanceof Error ? (cause.message.split("\n")[0] ?? "") : String(cause);

export class TextLayers extends Context.Service<
	TextLayers,
	{
		/** `takumi-<version>+<layout>`, without loading the native module. */
		readonly version: string;
		/** One hash of the font files the text can use; fails when `captions.fontsDir` has none. */
		readonly fontsHash: Effect.Effect<string, ShortsError>;
		/** The rows of the frame the text can reach. */
		readonly band: (text: DraftText) => TextBand;
		/** Exactly `frames` pictures of the band, each 1080 × band height × 4 bytes (straight RGBA). */
		readonly frames: (text: DraftText, frames: number) => Stream.Stream<Uint8Array, ShortsError>;
		/** Loads Takumi and draws one small picture: what `doctor` reports. */
		readonly probe: Effect.Effect<string, ShortsError>;
	}
>()("shorts-studio/TextLayers") {}

/** A Takumi renderer with the chain's fonts registered, the caption family first. */
interface FontedEngine extends LayoutFonts {
	readonly engine: Engine;
	readonly fontsHash: string;
}

/** Takumi reads an empty font stack as no fonts at all, so with none it gets no stack. */
const familiesOption = (fonted: FontedEngine) =>
	fonted.families.length === 0 ? {} : { fontFamilies: [...fonted.families] };

/** The size of one straight-RGBA picture of the band. */
const pictureBytes = (band: TextBand): number => FRAME.width * band.height * 4;

const isEmpty = (state: TextFrame): boolean =>
	state.caption === undefined && state.hook === undefined;

/** All the text a draft can show, for one check of which characters no font draws. */
const allText = (text: DraftText): string =>
	[text.hook ?? "", ...text.groups.map((group) => group.text)].join(" ");

/**
 * The service over `ctx`, loading Takumi with `load`. Tests pass a loader that fails, or one that
 * counts what's drawn.
 */
export const makeTextLayers = Effect.fnUntraced(function* (
	ctx: ProviderContext,
	load: () => Promise<TakumiModule>,
) {
	const module = yield* Effect.cached(
		Effect.tryPromise({ try: load, catch: (cause) => missingTakumi(messageOf(cause)) }),
	);
	const captionFont = ctx.config.captions?.font ?? DEFAULT_CAPTION_STYLE.font;
	const fonts = (family: string): Effect.Effect<FontChain, ShortsError> =>
		fontChain(ctx.paths.data, ctx.config.captions?.fontsDir, family);

	// One renderer per caption family and set of font files, made again when either changes (a
	// long-running MCP server).
	let current: (FontedEngine & { readonly family: string }) | undefined;
	const fontedEngine = Effect.fnUntraced(function* (family: string) {
		const chain = yield* fonts(family);
		if (current?.fontsHash === chain.hash && current.family === family) return current;
		const { Renderer } = yield* module;
		const engine = new Renderer();
		const registered = yield* Effect.forEach(chain.files, (font) =>
			Effect.tryPromise({
				try: async () => {
					const bytes = font.read();
					return { bytes, families: await engine.registerFont(bytes), file: font.file };
				},
				catch: (cause) =>
					fail(
						"missing-tool",
						`Takumi can't read the font ${font.file}: ${messageOf(cause)}`,
						"Replace it with a .ttf, .otf or .woff2 file that opens, or remove it from captions.fontsDir.",
					),
			}),
		);
		const names = [...new Set(registered.flatMap(({ families }) => families.map((f) => f.name)))];
		if (names.length > 0 && !names.includes(family)) {
			return yield* fail(
				"missing-tool",
				`captions.font "${family}" isn't among the fonts in captions.fontsDir (${names.join(", ")}).`,
				"Set captions.font to one of those families, or add its font files to captions.fontsDir.",
			);
		}
		const captionFile = registered.find(({ families }) => families.some((f) => f.name === family));
		current = {
			family,
			engine,
			// No font files: Takumi's built-in font, named by no family.
			families: names.length === 0 ? [] : [family, ...names.filter((name) => name !== family)],
			emPerAssSize: (captionFile && emPerAssSize(captionFile.bytes)) ?? ARIAL_EM_PER_ASS_SIZE,
			fontsHash: chain.hash,
		};
		return current;
	});

	const draw = (fonted: FontedEngine, state: TextFrame, text: DraftText, band: TextBand) =>
		Effect.tryPromise({
			try: (signal) =>
				fonted.engine.render(textLayout(state, text.style, band, fonted), {
					width: FRAME.width,
					height: band.height,
					format: "raw",
					...familiesOption(fonted),
					signal,
				}),
			catch: (cause) =>
				fail(
					"failed",
					`Takumi couldn't draw the text: ${messageOf(cause)}`,
					'Run it again; if it keeps failing, set render.text to "ass" and report the caption that broke it.',
				),
		}).pipe(
			Effect.flatMap((pixels) =>
				// Raw video has no framing: one picture of the wrong size would shift every later one.
				pixels.length === pictureBytes(band)
					? Effect.succeed(pixels)
					: Effect.fail(
							fail(
								"failed",
								`Takumi drew ${pixels.length} bytes for a ${FRAME.width}×${band.height} picture.`,
								'Set render.text to "ass", and report it with the Takumi version.',
							),
						),
			),
		);

	/** Says once which characters no font draws, so a box in the draft isn't a surprise. */
	const reportMissing = (fonted: FontedEngine, text: DraftText) =>
		Effect.tryPromise({
			try: async () => {
				const missing: Array<string> = [];
				await fonted.engine.measure(
					{ type: "text", text: allText(text) },
					{
						...familiesOption(fonted),
						loadFallbackFonts: (characters) => {
							missing.push(...characters);
							return undefined;
						},
					},
				);
				return missing;
			},
			// Only a warning: a check that fails leaves the drawing itself to say what's wrong.
			catch: () => "unchecked",
		}).pipe(
			Effect.orElseSucceed((): ReadonlyArray<string> => []),
			Effect.tap((missing) =>
				missing.length === 0
					? Effect.void
					: Effect.sync(() =>
							ctx.log(
								`No caption font draws ${missing.join(" ")}: they show as boxes. Add a font with them to captions.fontsDir.`,
							),
						),
			),
		);

	const frames = (text: DraftText, count: number): Stream.Stream<Uint8Array, ShortsError> =>
		Stream.unwrap(
			Effect.gen(function* () {
				const fonted = yield* fontedEngine(text.style.font);
				yield* reportMissing(fonted, text);
				const band = textBand(text.style);
				const transparent = new Uint8Array(pictureBytes(band));
				const runs = textRuns(textTimeline(text.groups, text.style, text.hook), count);
				const picture = (run: TextRun) =>
					isEmpty(run.state) ? Effect.succeed(transparent) : draw(fonted, run.state, text, band);
				return Stream.fromArray(runs).pipe(
					// One picture per run, repeated for its frames, then let go.
					Stream.mapEffect((run) =>
						Effect.map(picture(run), (pixels) => ({ pixels, repeats: run.frames })),
					),
					Stream.flatMap(({ pixels, repeats }) =>
						Stream.make(pixels).pipe(Stream.repeat(Schedule.recurs(repeats - 1))),
					),
				);
			}),
		);

	const probe = Effect.gen(function* () {
		const fonted = yield* fontedEngine(captionFont);
		yield* Effect.tryPromise({
			try: () =>
				fonted.engine.render(
					{ type: "text", text: "Aa" },
					{ width: 32, height: 32, format: "raw" },
				),
			catch: (cause) => missingTakumi(messageOf(cause)),
		});
		return `Takumi ${TAKUMI_VERSION} loads and draws text`;
	});

	return TextLayers.of({
		version: `takumi-${TAKUMI_VERSION}+${LAYOUT_VERSION}`,
		fontsHash: Effect.map(fonts(captionFont), (chain) => chain.hash),
		band: (text) => textBand(text.style),
		frames,
		probe,
	});
});

export const takumiLayer = Layer.effect(
	TextLayers,
	Effect.gen(function* () {
		const ctx = yield* ProviderEnv;
		return yield* makeTextLayers(ctx, () => import("@takumi-rs/core"));
	}),
);
