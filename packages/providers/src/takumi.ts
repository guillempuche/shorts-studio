// Takumi (HTML-like layouts to pictures, in Rust, no browser) draws a draft's captions and hook as
// raw RGBA frames of the text band, for ffmpeg to blend over the beats; and slides, covers and
// layout checks as whole pictures (the `LayoutDrawer` port).
//
// The native module loads only when text is drawn or measured, or `doctor` checks it, so a machine
// without a Takumi build still renders with ASS. Working out the look of a draft Takumi draws, a
// cover or a carousel measures its text. Fonts come from the job, already read by the use case:
// Takumi never looks a font up by name.

import { emPerAssSize } from "@shorts-studio/domain/font-file";
import { type Box, LINE_HEIGHT, stackWidth, textRoom } from "@shorts-studio/domain/layouts";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import type { FontRole } from "@shorts-studio/domain/manifest/resolved-look";
import { cellRect } from "@shorts-studio/domain/preview";
import { LONG_WORD_SCALES, PREVIEW } from "@shorts-studio/domain/render/numbers";
import { hasRightToLeft } from "@shorts-studio/domain/text-direction";
import {
	type TextFrame,
	type TextRun,
	textRuns,
	textTimeline,
} from "@shorts-studio/domain/text-timeline";
import { fail, type ShortsError } from "@shorts-studio/kernel";
import {
	type BoxFit,
	type DraftText,
	LayoutDrawer,
	type PictureJob,
	type SheetJob,
	type TextFonts,
	type WideWord,
} from "@shorts-studio/usecases/render/ports";
import type { MeasuredNode } from "@takumi-rs/core";
import { Array as Arr, Context, Effect, Layer, Schedule, Stream } from "effect";
import { AS_SET, type LongWords } from "./long-words.ts";
import {
	ARIAL_EM_PER_ASS_SIZE,
	type BandFit,
	bandFontSize,
	boxFontSize,
	captionBand,
	captionLayer,
	LAYOUT_STYLES_VERSION,
	type LayoutFonts,
	type PictureDesign,
	photoNode,
	pictureBox,
	pictureLayout,
	type TextBand,
	type TextFit,
	wordsIn,
} from "./takumi-layout.ts";
import { orderedLines, type Piece } from "./text-order.ts";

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
		/** `takumi-<version>+<box styles' version>`, without loading the native module. */
		readonly version: string;
		/** The rows of the frame the text can reach. */
		readonly band: (text: DraftText) => TextBand;
		/** Exactly `frames` pictures of the band, each 1080 × band height × 4 bytes (straight RGBA). */
		readonly frames: (text: DraftText, frames: number) => Stream.Stream<Uint8Array, ShortsError>;
		/** The band on frame `frame` alone, as `frames` draws it there: a preview's text. */
		readonly at: (text: DraftText, frame: number) => Effect.Effect<Uint8Array, ShortsError>;
		/** Loads Takumi and draws one small picture: what `doctor` reports. */
		readonly probe: Effect.Effect<string, ShortsError>;
		/** Slides, covers and layout checks. */
		readonly drawer: LayoutDrawer["Service"];
	}
>()("shorts-studio/TextLayers") {}

/** The size of one straight-RGBA picture of the band. */
const pictureBytes = (band: TextBand): number => FRAME.width * band.height * 4;

const isEmpty = (state: TextFrame): boolean =>
	state.caption === undefined && state.hook === undefined;

/** Takumi reads an empty font stack as no fonts at all, so with none it gets no stack. */
const familiesOption = (families: ReadonlyArray<string>) =>
	families.length === 0 ? {} : { fontFamilies: [...families] };

/** The face libass draws captions with, read for its size ratio so both renderers match. */
const captionEmPerAssSize = (fonts: TextFonts): number => {
	const family = fonts.chains.captions[0]?.toLowerCase();
	// Ranked as assFaceOf in usecases/src/fonts.ts ranks them: upright first, then nearest bold.
	const face = fonts.files
		.filter((font) => font.face.family.toLowerCase() === family)
		.sort(
			(a, b) =>
				Number(a.face.italic) - Number(b.face.italic) ||
				Math.abs(a.face.weight - 700) - Math.abs(b.face.weight - 700),
		)[0];
	return (face && emPerAssSize(face.bytes)) ?? ARIAL_EM_PER_ASS_SIZE;
};

/**
 * A measured block's words, row by row. The word row is a block's first child in every box style,
 * and Takumi gives each word's place in its transform: a 2D matrix [a, b, c, d, e, f], where `f`
 * is the vertical translation.
 */
const rowsOf = (
	block: MeasuredNode | undefined,
): ReadonlyArray<Arr.NonEmptyReadonlyArray<MeasuredNode>> => {
	const words = block?.children[0]?.children ?? [];
	const topOf = (word: MeasuredNode) => Math.round(word.transform[5]);
	return Arr.isReadonlyArrayNonEmpty(words)
		? Arr.groupWith(words, (a, b) => topOf(a) === topOf(b))
		: [];
};

/**
 * A word without the spaces and line breaks at its ends. Takumi gives them no room when it measures
 * the word, but would once an ordered piece has marks around it. A no-break space always has room.
 */
const withoutOuterSpaces = (word: string): string =>
	word.replace(/^[ \t\n\r\f]+|[ \t\n\r\f]+$/g, "");

/** How many lines of text at `fontSize` are `height` tall together. */
const linesTall = (height: number, fontSize: number): number =>
	Math.round(height / (LINE_HEIGHT * fontSize));

/** A block's words, row by row. */
type Rows = ReturnType<typeof rowsOf>;

/**
 * How many lines a block's words take. Counted from the words' boxes, whose height is the line
 * height in any font: letters from two fonts on one line start at different heights. A word that
 * breaks (Japanese, a long link) can take several lines by itself.
 */
const countLines = (rows: Rows, fontSize: number): number =>
	rows
		.map((words) => linesTall(Math.max(...words.map((word) => word.height)), fontSize))
		.reduce((sum, rowLines) => sum + rowLines, 0);

/** Takumi's widths are floats: a word this few pixels wider than its box still fits it. */
const WIDTH_TOLERANCE = 1;

/** A box's text, and how to measure it with its long words fitted some way. */
interface TextToFit {
	readonly words: ReadonlyArray<string>;
	readonly box: Box;
	/** The width of the box's stack. */
	readonly width: number;
	/** Before a long word shrinks it. */
	readonly fontSize: number;
	readonly measure: (longWords: LongWords) => Effect.Effect<MeasuredNode | undefined, ShortsError>;
}

/** A box's text made to fit, and what came of it. */
interface FittedText extends TextFit {
	readonly lineCount: number;
	readonly wideWords: ReadonlyArray<WideWord>;
	readonly wrappedWords: ReadonlyArray<string>;
}

/** How a sheet's cell picture is named among the render's images. */
const cellSource = (i: number): string => `cell-${i}.jpg`;

/** Dark, so the cells' own edges show against it. */
const SHEET_BACKGROUND = "#1c1c1c";

/** A sheet: each cell's picture where `cellRect` puts it, its label in the strip below. */
const sheetLayout = (job: SheetJob) => ({
	type: "container" as const,
	style: {
		position: "relative" as const,
		width: job.grid.size.width,
		height: job.grid.size.height,
		backgroundColor: SHEET_BACKGROUND,
	},
	children: job.cells.map((cell, i) => {
		const rect = cellRect(job.grid, i);
		return {
			type: "container" as const,
			style: {
				position: "absolute" as const,
				left: rect.x,
				top: rect.y,
				width: rect.width,
				display: "flex" as const,
				flexDirection: "column" as const,
			},
			children: [
				{
					type: "image" as const,
					src: cellSource(i),
					style: { width: rect.width, height: rect.height },
				},
				{
					type: "text" as const,
					text: cell.label,
					style: {
						height: PREVIEW.sheet.label,
						fontSize: PREVIEW.sheet.labelText,
						lineHeight: `${PREVIEW.sheet.label}px`,
						paddingLeft: PREVIEW.sheet.gap * 2,
						color: "#ffffff",
					},
				},
			],
		};
	}),
});

/**
 * The service over a loader for Takumi. Tests pass a loader that fails, or one that counts what's
 * drawn.
 */
export const makeTextLayers = Effect.fnUntraced(function* (load: () => Promise<TakumiModule>) {
	const module = yield* Effect.cached(
		Effect.tryPromise({ try: load, catch: (cause) => missingTakumi(messageOf(cause)) }),
	);

	// One renderer per set of font files, made again when it changes (a long-running MCP server).
	let current: { readonly hash: string; readonly engine: Engine } | undefined;
	const engineFor = Effect.fnUntraced(function* (fonts: TextFonts) {
		if (current?.hash === fonts.hash) return current.engine;
		const { Renderer } = yield* module;
		const engine = new Renderer();
		yield* Effect.forEach(fonts.files, (font) =>
			Effect.tryPromise({
				// Registered under the family the look names it by, whatever the file calls it.
				try: () => engine.registerFont({ data: font.bytes, name: font.face.family }),
				catch: (cause) =>
					fail(
						"missing-tool",
						`Takumi can't read the font ${font.file}: ${messageOf(cause)}`,
						"Replace it with a .ttf or .otf file that opens (font add --replace), or remove it from fonts/.",
					),
			}),
		);
		current = { hash: fonts.hash, engine };
		return engine;
	});

	const drawFailed = (cause: unknown) =>
		fail(
			"failed",
			`Takumi couldn't draw the text: ${messageOf(cause)}`,
			'Run it again; if it keeps failing, report the text that broke it. Only a draft\'s captions and hook can do without Takumi: set render.text to "ass" in config.json.',
		);

	/**
	 * The lines `words` are drawn in, or undefined when Takumi wraps them itself: without
	 * right-to-left letters, reading order is the order drawn. `rows` is the same text laid out in
	 * reading order at `fontSize`, which shows where its lines break.
	 */
	const linesOf = Effect.fnUntraced(function* (
		words: ReadonlyArray<{ readonly text: string; readonly word: number }>,
		fontSize: number,
		rows: Rows,
	) {
		if (!words.some(({ text }) => hasRightToLeft(text))) return undefined;

		const found = rows.flat().length;
		// Words left out of the lines would vanish from the picture.
		if (found !== words.length) {
			return yield* drawFailed(new Error(`it measured ${found} of ${words.length} words`));
		}

		const lines = orderedLines(
			words.map(({ text }) => text),
			rows.map((row) => row.length),
		);
		return Arr.zipWith(lines, rows, (line, row) => {
			// A word too long for a line (a link, Japanese) has its row to itself, and only Takumi can
			// break it: it's drawn whole, not in pieces.
			const tooLong = row.length === 1 && linesTall(row[0].height, fontSize) > 1;
			return (tooLong ? line.slice(0, 1) : line).map((piece): Piece => {
				if (piece === "gap") return piece;
				// Back to the word's number in the whole text, which its colour goes by.
				const { text, word } = words[piece.word] ?? piece;
				return tooLong ? { word, text, wraps: true } : { ...piece, word };
			});
		});
	});

	/**
	 * Makes a box's text fit. Text whose words all fit the box's width stays as its look sets it.
	 * Otherwise the first of these that holds the words and all the lines is used: slightly smaller
	 * text, then the wide words broken between their parts, at each size down to the smallest. If the
	 * lines never fit, it's the smallest size, which overflows least. A part too wide even there is
	 * cut.
	 */
	const fitText = Effect.fnUntraced(function* ({
		words,
		box,
		width,
		fontSize,
		measure,
	}: TextToFit) {
		// Takumi measures no box for a word that's empty or only spaces, which a transcript can hold.
		const visible = words
			.map((text, word) => ({ text: withoutOuterSpaces(text), word }))
			.filter(({ text }) => text !== "");

		/** The text laid out one way, and its words still wider than the box. */
		const layOut = (longWords: LongWords) =>
			Effect.map(measure(longWords), (block) => {
				const rows = rowsOf(block);
				const drawnFontSize = fontSize * longWords.scale;
				const room = textRoom(box, width, drawnFontSize);
				const wide = Arr.zipWith(visible, rows.flat(), (word, drawn) => ({
					...word,
					over: drawn.width - room,
					// Takumi starts new lines at a hyphen unasked, and then gives only the widest line.
					onOneLine: linesTall(drawn.height, drawnFontSize) === 1,
				})).filter(({ over }) => over > WIDTH_TOLERANCE);
				const lineCount = countLines(rows, drawnFontSize);
				return { longWords, rows, drawnFontSize, wide, lineCount };
			});

		const asSet = yield* layOut(AS_SET);
		const fitWide = Effect.gen(function* () {
			const brokenBetweenParts = asSet.wide.map(({ word }) => [word, "parts"] as const);
			const attempts: ReadonlyArray<LongWords> = [
				...LONG_WORD_SCALES.whole.map((scale) => ({ scale, breaks: new Map() })),
				...LONG_WORD_SCALES.broken.map((scale) => ({ scale, breaks: new Map(brokenBetweenParts) })),
			];
			const laidOut = yield* Effect.forEach(attempts, layOut);
			const fitting = laidOut.filter(({ wide }) => wide.length === 0);
			// Attempts go from the largest text to the smallest, so the last one overflows least.
			const best = fitting.find((laid) => laid.lineCount <= box.maxLines) ?? fitting.at(-1);
			if (best !== undefined) return best;

			const smallest = laidOut.at(-1) ?? asSet;
			const cutAnywhere = smallest.wide.map(({ word }) => [word, "anywhere"] as const);
			return yield* layOut({
				...smallest.longWords,
				breaks: new Map([...brokenBetweenParts, ...cutAnywhere]),
			});
		});
		const { longWords, rows, drawnFontSize, lineCount } =
			asSet.wide.length === 0 ? asSet : yield* fitWide;

		const tooWide = new Set(asSet.wide.map(({ word }) => word));
		const fitted: FittedText = {
			longWords,
			lines: yield* linesOf(visible, drawnFontSize, rows),
			lineCount,
			wideWords: asSet.wide.map(({ text, word, over, onOneLine }) => ({
				text,
				...(onOneLine ? { over: Math.ceil(over) } : {}),
				cut: longWords.breaks.get(word) === "anywhere",
			})),
			wrappedWords: Arr.zip(visible, asSet.rows.flat())
				.filter(([{ word }, drawn]) => !tooWide.has(word) && linesTall(drawn.height, fontSize) > 1)
				.map(([{ text }]) => text),
		};
		return fitted;
	});

	const drawBand = (
		engine: Engine,
		layout: LayoutFonts,
		state: TextFrame,
		text: DraftText,
		band: TextBand,
		fit: BandFit,
	) =>
		Effect.tryPromise({
			try: (signal) =>
				engine.render(captionLayer(state, text, band, layout, fit), {
					width: FRAME.width,
					height: band.height,
					format: "raw",
					...familiesOption(layout.families),
					signal,
				}),
			catch: drawFailed,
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

	/** What drawing `text`'s band needs: the engine with its fonts, the caption fonts and the band. */
	const bandOf = Effect.fnUntraced(function* (text: DraftText) {
		const engine = yield* engineFor(text.fonts);
		const layout: LayoutFonts = {
			families: text.fonts.chains.captions,
			emPerAssSize: captionEmPerAssSize(text.fonts),
		};
		const band = captionBand(text.layout, text.style);
		const transparent = new Uint8Array(pictureBytes(band));
		/** Fits the one text in `state`, laid out in reading order. */
		const fitBlock = (
			role: "caption" | "hook",
			words: ReadonlyArray<string>,
			state: TextFrame,
		): Effect.Effect<TextFit | undefined, ShortsError> => {
			const stack = text.layout.stacks.find((each) => each.boxes.some((box) => box.role === role));
			const box = stack?.boxes.find((each) => each.role === role);
			if (stack === undefined || box === undefined) return Effect.succeed(undefined);
			return fitText({
				words,
				box,
				width: stackWidth(stack, FRAME.width),
				fontSize: bandFontSize(role, text, layout.emPerAssSize),
				measure: (longWords) =>
					Effect.tryPromise({
						try: () =>
							engine.measure(
								captionLayer(state, text, band, layout, {
									[role]: { longWords, lines: undefined },
								}),
								{ width: FRAME.width, height: band.height, ...familiesOption(layout.families) },
							),
						catch: drawFailed,
					}).pipe(Effect.map((root) => root.children[0])),
			});
		};

		const timeline = textTimeline(text.groups, text.style, text.hook);
		// A caption fits the same way on each of its frames, so it's measured once, when first drawn.
		const captionFits = yield* Effect.forEach(timeline.captions, (caption, index) => {
			const words = caption.words.map((word) => word.text);
			const shown = { index, text: caption.text, words, spoken: 0, age: 0 };
			return Effect.cached(fitBlock("caption", words, { caption: shown, hook: undefined }));
		});
		const hook = timeline.hook?.text;
		const hookFit =
			hook === undefined
				? undefined
				: yield* fitBlock("hook", wordsIn(hook), {
						caption: undefined,
						hook: { text: hook, age: 0 },
					});

		const picture = Effect.fnUntraced(function* (state: TextFrame) {
			if (isEmpty(state)) return transparent;
			const caption = state.caption && captionFits[state.caption.index];
			const fit = { caption: caption && (yield* caption), hook: hookFit };
			return yield* drawBand(engine, layout, state, text, band, fit);
		});
		return { picture, timeline };
	});

	const frames = (text: DraftText, count: number): Stream.Stream<Uint8Array, ShortsError> =>
		Stream.unwrap(
			Effect.gen(function* () {
				const { picture, timeline } = yield* bandOf(text);
				return Stream.fromArray(textRuns(timeline, count)).pipe(
					// One picture per run, repeated for its frames, then let go.
					Stream.mapEffect((run: TextRun) =>
						Effect.map(picture(run.state), (pixels) => ({ pixels, repeats: run.frames })),
					),
					Stream.flatMap(({ pixels, repeats }) =>
						Stream.make(pixels).pipe(Stream.repeat(Schedule.recurs(repeats - 1))),
					),
				);
			}),
		);

	const at = (text: DraftText, frame: number) =>
		Effect.gen(function* () {
			const { picture, timeline } = yield* bandOf(text);
			// The last run up to the frame is the state drawn on it, its entrance settled as `frames` settles it.
			const state = textRuns(timeline, frame + 1).at(-1)?.state;
			return yield* picture(state ?? { caption: undefined, hook: undefined });
		});

	const designOf = (job: PictureJob): PictureDesign => ({
		layout: job.layout,
		look: job.look,
		text: job.text,
		size: job.size,
		photo: job.photo,
		emPerAssSize: captionEmPerAssSize(job.fonts),
		// A draft draws its captions and hook in the captions' font, whatever font their box names.
		families: (box) =>
			job.fonts.chains[
				box.role === "caption" || box.role === "hook" ? "captions" : (box.font as FontRole)
			],
	});

	const measureBox = (engine: Engine, box: Box, width: number, design: PictureDesign) =>
		Effect.tryPromise({
			try: () =>
				engine.measure(
					{
						type: "container",
						style: { display: "flex", width },
						// An outline never moves a letter, so the letters alone are measured.
						children: [
							pictureBox(box.style === "outline" ? { ...box, style: "plain" } : box, design),
						],
					},
					{ width, height: design.size.height, ...familiesOption(design.families(box)) },
				),
			catch: drawFailed,
		}).pipe(Effect.map((measured) => measured.children[0]));

	/** Each box of `design` with its text made to fit. */
	const fitBoxes = (engine: Engine, design: PictureDesign) =>
		Effect.forEach(
			design.layout.stacks.flatMap((stack) =>
				stack.boxes.map((box) => ({ box, width: stackWidth(stack, design.size.width) })),
			),
			({ box, width }) =>
				fitText({
					words: wordsIn(design.text[box.role] ?? ""),
					box,
					width,
					fontSize: boxFontSize(box, design),
					measure: (longWords) =>
						measureBox(engine, box, width, {
							...design,
							fit: () => ({ longWords, lines: undefined }),
						}),
				}).pipe(Effect.map((fit) => ({ box, fit }))),
		);

	const drawer: LayoutDrawer["Service"] = {
		version: `takumi-${TAKUMI_VERSION}+${LAYOUT_STYLES_VERSION}`,
		measure: (job) =>
			Effect.gen(function* () {
				const engine = yield* engineFor(job.fonts);
				const design = designOf(job);
				const boxes = yield* fitBoxes(engine, design);
				return boxes.map(({ box, fit }): BoxFit => {
					const { scale } = fit.longWords;
					const lineHeight = LINE_HEIGHT * boxFontSize(box, design) * scale;
					return {
						role: box.role,
						lines: fit.lineCount,
						overflow: Math.max(0, Math.ceil((fit.lineCount - box.maxLines) * lineHeight)),
						scale,
						wideWords: fit.wideWords,
						wrappedWords: fit.wrappedWords,
					};
				});
			}),
		draw: (job) =>
			Effect.gen(function* () {
				const engine = yield* engineFor(job.fonts);
				const design = designOf(job);
				const fits = new Map(
					(yield* fitBoxes(engine, design)).map(({ box, fit }) => [box, fit] as const),
				);
				const png = yield* Effect.tryPromise({
					try: () =>
						engine.render(pictureLayout({ ...design, fit: (box) => fits.get(box) }), {
							width: job.size.width,
							height: job.size.height,
							format: "png",
						}),
					catch: drawFailed,
				});
				return new Uint8Array(png);
			}),
		drawPhoto: (photo, size) =>
			Effect.gen(function* () {
				const { Renderer } = yield* module;
				const png = yield* Effect.tryPromise({
					try: () =>
						new Renderer().render(
							{
								type: "container",
								style: { position: "relative", width: size.width, height: size.height },
								children: [photoNode(photo)],
							},
							{ width: size.width, height: size.height, format: "png" },
						),
					catch: drawFailed,
				});
				return new Uint8Array(png);
			}),
		sheet: (job) =>
			Effect.gen(function* () {
				const engine = yield* engineFor(job.fonts);
				const jpeg = yield* Effect.tryPromise({
					try: () =>
						engine.render(sheetLayout(job), {
							width: job.grid.size.width,
							height: job.grid.size.height,
							format: "jpeg",
							quality: PREVIEW.jpegQuality,
							images: job.cells.map((cell, i) => ({ src: cellSource(i), data: cell.picture })),
							...familiesOption(job.fonts.chains.captions),
						}),
					catch: drawFailed,
				});
				return new Uint8Array(jpeg);
			}),
		missingLetters: (text, fonts, role) =>
			Effect.gen(function* () {
				const engine = yield* engineFor(fonts);
				return yield* Effect.tryPromise({
					try: async () => {
						const missing: Array<string> = [];
						await engine.measure(
							{ type: "text", text },
							{
								...familiesOption(fonts.chains[role]),
								loadFallbackFonts: (characters) => {
									missing.push(...characters);
									return undefined;
								},
							},
						);
						return [...new Set(missing)];
					},
					catch: drawFailed,
				});
			}),
	};

	const probe = Effect.gen(function* () {
		const { Renderer } = yield* module;
		yield* Effect.tryPromise({
			try: () =>
				new Renderer().render(
					{ type: "text", text: "Aa" },
					{ width: 32, height: 32, format: "raw" },
				),
			catch: (cause) => missingTakumi(messageOf(cause)),
		});
		return `Takumi ${TAKUMI_VERSION} loads and draws text`;
	});

	return TextLayers.of({
		version: `takumi-${TAKUMI_VERSION}+${LAYOUT_STYLES_VERSION}`,
		band: (text) => captionBand(text.layout, text.style),
		frames,
		at,
		probe,
		drawer,
	});
});

export const takumiLayer = Layer.effect(
	TextLayers,
	makeTextLayers(() => import("@takumi-rs/core")),
);

/** The `LayoutDrawer` port, from the same Takumi. */
export const layoutDrawerLayer = Layer.effect(
	LayoutDrawer,
	TextLayers.useSync((layers) => layers.drawer),
).pipe(Layer.provide(takumiLayer));
