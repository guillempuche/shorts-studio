// Layouts drawn by Takumi: one tested function per box style (outline, boxed, plain), placed by the
// layout's data (packages/domain/src/layouts.ts). Captions and the hook are drawn over a band of
// the video frame, with a pop-in and a slide-in; slides and covers are whole pictures.
//
// `bold-outline` matches the ASS look: bold text in the look's colour, a black outline and a soft
// shadow, the accent for spoken words. Text only ever goes into text nodes, which Takumi never reads as markup.

import type { CaptionStyle } from "@shorts-studio/domain/captions";
import {
	BOX_PADDING,
	type Box,
	type BoxRole,
	type BoxStyle,
	DEFAULT_GAP,
	type Layout,
	LINE_HEIGHT,
	OUTLINE,
	outlineWidth,
	SHADOW_OFFSET,
	type Stack,
	stackHeight,
} from "@shorts-studio/domain/layouts";
import { cssColour } from "@shorts-studio/domain/look";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import type { ResolvedLook } from "@shorts-studio/domain/manifest/resolved-look";
import { TEXT_MOTION } from "@shorts-studio/domain/render/numbers";
import { CAPTION_LIMITS } from "@shorts-studio/domain/story/numbers";
import type { TextFrame } from "@shorts-studio/domain/text-timeline";
import type { BoxTexts, PicturePhoto } from "@shorts-studio/usecases/render/ports";
import type { ContainerNode, Node, NodeMetadata } from "@takumi-rs/core";
import { AS_SET, brokenWord, type LongWords, type WordBreak } from "./long-words.ts";
import type { Piece } from "./text-order.ts";

/**
 * Bump when a box style, the scrim or the band draws differently: it's part of every Takumi
 * draft's look, as the layouts' own data is.
 */
export const LAYOUT_STYLES_VERSION = "layouts-1";

/** The rows of the frame text can reach. Even, since the blend is in 4:2:0. */
export interface TextBand {
	readonly top: number;
	readonly height: number;
}

const SHADOW = { offset: SHADOW_OFFSET, colour: "rgba(0, 0, 0, 0.6)" } as const;
/**
 * libass sizes a font by its full height, CSS by its em (`emPerAssSize` in font-file.ts). Arial's
 * height is 1.117 em; it stands in for Takumi's built-in font, which has no file to read.
 */
export const ARIAL_EM_PER_ASS_SIZE = 2048 / 2288;
/** A wide bold letter, as a share of the font size: a generous guess at how lines wrap. */
const WIDE_LETTER_EM = 0.7;
/** Room below the caption block's last line for outline, shadow and descenders. */
const BELOW_CAPTION = 40;
/** How far up (or down) a scrim's gradient reaches, as a share of the picture. */
const SCRIM_REACH = 0.6;
const BLACK = "#000000";

const evenDown = (n: number): number => 2 * Math.floor(n / 2);
const evenUp = (n: number): number => 2 * Math.ceil(n / 2);

const allBoxes = (layout: Layout): ReadonlyArray<{ readonly stack: Stack; readonly box: Box }> =>
	layout.stacks.flatMap((stack) => stack.boxes.map((box) => ({ stack, box })));

const stackOf = (layout: Layout, role: BoxRole) =>
	allBoxes(layout).find((entry) => entry.box.role === role);

/**
 * The tallest a caption can be at `fontSize`: its longest text, wrapped at wide letters. Counted
 * at a full em per size unit, more than any font's real em, so the band never cuts text off.
 */
const tallestCaption = (fontSize: number, width: number): number => {
	const lines = Math.ceil((CAPTION_LIMITS.maxChars * WIDE_LETTER_EM * fontSize) / width);
	return lines * LINE_HEIGHT * fontSize + 2 * OUTLINE.caption;
};

/** Extra room a box style takes beyond its letters: a box's padding, or nothing. */
const styleRoom = (style: BoxStyle, fontSize: number): number =>
	style === "boxed" ? 2 * BOX_PADDING.block * fontSize : 0;

/**
 * The rows a caption layout's text can reach, from where the hook starts sliding in down to below
 * the caption block, which grows up from its bottom edge. A larger font raises the top; the frame
 * bounds both ends.
 */
export const captionBand = (layout: Layout, style: CaptionStyle): TextBand => {
	let top: number = FRAME.height;
	let bottom: number = 0;
	for (const stack of layout.stacks) {
		const width = FRAME.width - stack.left - stack.right;
		if (stack.anchor === "bottom") {
			const edge = FRAME.height - stack.edge;
			const caption = stack.boxes.find((box) => box.role === "caption");
			const fontSize = style.fontSize * (caption?.size ?? 1);
			const tall =
				caption === undefined
					? stackHeight(stack, style.fontSize)
					: tallestCaption(fontSize, width) + styleRoom(caption.style, fontSize);
			top = Math.min(top, edge - tall);
			bottom = Math.max(bottom, edge + BELOW_CAPTION);
		} else {
			const slides = stack.boxes.some((box) => box.role === "hook");
			top = Math.min(
				top,
				stack.edge - (slides ? TEXT_MOTION.hookSlideIn.distance : 0) - OUTLINE.hook,
			);
			bottom = Math.max(bottom, stack.edge + stackHeight(stack, style.fontSize));
		}
	}
	const evenTop = Math.max(0, evenDown(top));
	return { top: evenTop, height: Math.min(FRAME.height, evenUp(bottom)) - evenTop };
};

type Style = NonNullable<NodeMetadata["style"]>;

/** A word and its colour: captions colour each word as it's spoken. */
interface Word {
	readonly text: string;
	readonly colour: string;
	/** Set for a word wider than its box. */
	readonly wordBreak: WordBreak | undefined;
}

/** A text's lines in the order they're drawn, each from left to right (`orderedLines`). */
export type Lines = ReadonlyArray<ReadonlyArray<Piece>>;

/** What a block's words need to fit it, and to read in order. */
export interface TextFit {
	readonly longWords: LongWords;
	/** Set for text with right-to-left letters; without them Takumi wraps the words itself. */
	readonly lines: Lines | undefined;
}

/** Text drawn as the look sets it, wrapped by Takumi: how it's measured first. */
const UNFITTED: TextFit = { longWords: AS_SET, lines: undefined };

/** The words of one block of text. */
interface BlockText {
	readonly words: ReadonlyArray<Word>;
	/** Set for text with right-to-left letters; without them Takumi wraps the words itself. */
	readonly lines: Lines | undefined;
	/** The edge of its block the text grows from. */
	readonly edge: Style["justifyContent"];
}

/** The space between two words. */
const WORD_GAP = "0.25em";

const wrapsInside = (piece: Piece): boolean => piece !== "gap" && piece.wraps === true;

/**
 * Text that may take several lines: a word wider than its box breaks where `wordBreak` says. Any
 * other word gets no extra style: its picture would change, and the look its render records wouldn't.
 */
const wrappingText = (text: string, colour: string, wordBreak: WordBreak | undefined): Node => ({
	type: "text",
	text: wordBreak === undefined ? text : brokenWord(text),
	style: {
		color: colour,
		...(wordBreak === undefined ? {} : { textAlign: "center" }),
		...(wordBreak === "anywhere" ? { overflowWrap: "anywhere" } : {}),
	},
});

/**
 * Lines whose breaks and order are already known: one row each, which never wraps unless its word
 * is too long for a line. Text of several lines takes its block's whole width, as text Takumi wraps
 * does, so a box around either is as wide.
 */
const orderedRows = (
	{ words, edge }: BlockText,
	lines: Lines,
	extra: Style,
	fill?: string,
): ContainerNode => ({
	type: "container",
	style: {
		display: "flex",
		flexDirection: "column",
		alignItems: "center",
		justifyContent: edge ?? "flex-start",
		...(lines.length > 1 || lines.flat().some(wrapsInside) ? { width: "100%" } : {}),
		...extra,
	},
	children: lines.map((line) => ({
		type: "container",
		style: { display: "flex", flexDirection: "row" },
		children: line.map((piece): Node => {
			if (piece === "gap") return { type: "container", style: { width: WORD_GAP }, children: [] };
			const word = words[piece.word];
			const colour = fill ?? word?.colour ?? BLACK;
			return wrapsInside(piece)
				? wrappingText(piece.text, colour, word?.wordBreak)
				: { type: "text", text: piece.text, style: { color: colour, whiteSpace: "nowrap" } };
		}),
	})),
});

/**
 * Words as flex items, so each can take its own colour. Takumi keeps them in reading order from
 * left to right, so text with right-to-left letters is drawn from its `lines` instead. Lines wrap
 * greedily, not balanced.
 */
const wordRow = (text: BlockText, extra: Style, fill?: string): ContainerNode =>
	text.lines !== undefined
		? orderedRows(text, text.lines, extra, fill)
		: {
				type: "container",
				style: {
					display: "flex",
					flexDirection: "row",
					flexWrap: "wrap",
					justifyContent: "center",
					alignContent: "inherit",
					columnGap: WORD_GAP,
					...extra,
				},
				children: text.words.map((word) =>
					wrappingText(word.text, fill ?? word.colour, word.wordBreak),
				),
			};

/**
 * A text's words. Without spaces (Japanese) it's one, which Takumi wraps between letters.
 * Words already apart stay as they are, since one from a transcript can hold a space.
 */
export const wordsIn = (text: string | ReadonlyArray<string>): ReadonlyArray<string> => {
	if (typeof text !== "string") return text;
	return /\s/.test(text.trim()) ? text.trim().split(/\s+/) : [text];
};

/**
 * The outline style: one block drawn twice in the same place, first as its outline and shadow,
 * then filled on top. Takumi draws a stroke over the letters (`paint-order` is ignored), which
 * would thin them, so the outline gets its own layer underneath.
 */
const outlined = (box: Style, text: BlockText, outline: number, sizing: Sizing): ContainerNode => {
	const layer = { position: "absolute", inset: 0 } as const;
	return {
		type: "container",
		style: box,
		children: [
			wordRow(
				text,
				{
					...layer,
					// A stroke straddles the letters' edge; the letters layer covers its inner half.
					WebkitTextStroke: `${2 * outline}px ${BLACK}`,
					textShadow: `${SHADOW.offset}px ${SHADOW.offset}px 0 ${SHADOW.colour}`,
				},
				BLACK,
			),
			// In a stack the letters set the box's height, the outline lying over the same rows. They
			// stay positioned, so they paint over it.
			wordRow(text, sizing === "by-text" ? { position: "relative" } : layer),
		],
	};
};

/**
 * The boxed style: the words on a rounded box in the look's background colour, as tight as the
 * text, at the block's edge its text grows from (the caption's bottom, the hook's top).
 */
const boxed = (box: Style, text: BlockText, look: ResolvedLook): ContainerNode => ({
	type: "container",
	style: {
		...box,
		display: "flex",
		flexDirection: "column",
		justifyContent: box.alignContent ?? "flex-start",
		alignItems: "center",
	},
	children: [
		wordRow(text, {
			flexGrow: 0,
			maxWidth: "100%",
			backgroundColor: cssColour(look.colours.background),
			borderRadius: look.cornerRadius,
			padding: `${BOX_PADDING.block}em ${BOX_PADDING.inline}em`,
		}),
	],
});

/** The plain style: bold letters with a soft shadow, for text over a scrim or a colour. */
const plain = (box: Style, text: BlockText): ContainerNode => ({
	type: "container",
	style: box,
	children: [
		wordRow(text, { textShadow: `${SHADOW.offset}px ${SHADOW.offset}px 0 ${SHADOW.colour}` }),
	],
});

/**
 * How a box gets its height: from its block (a caption band's fixed rows) or from its text (a
 * box in a slide's stack, which the next box sits under).
 */
type Sizing = "by-block" | "by-text";

const styled = (
	style: BoxStyle,
	box: Style,
	words: ReadonlyArray<Word>,
	lines: Lines | undefined,
	look: ResolvedLook,
	outline: number,
	sizing: Sizing = "by-block",
): ContainerNode => {
	const text: BlockText = { words, lines, edge: box.alignContent };
	if (style === "outline") return outlined(box, text, outline, sizing);
	if (style === "boxed") return boxed(box, text, look);
	return plain(box, text);
};

/** How far an entrance has got, eased out: 0 on its first frame, 1 once settled. */
const entered = (age: number, frames: number): number => {
	const t = Math.min(1, age / frames);
	return 1 - (1 - t) ** 2;
};

/** The fonts a layout draws with: families in fallback order, and the caption font's size scale. */
export interface LayoutFonts {
	/** Empty: Takumi's built-in font. */
	readonly families: ReadonlyArray<string>;
	readonly emPerAssSize: number;
}

/** What a caption layer is drawn from: the caption style, its layout and the brand's look. */
export interface CaptionDesign {
	readonly style: CaptionStyle;
	readonly layout: Layout;
	readonly look: ResolvedLook;
}

/** The font size a band's text is drawn at, in pixels. */
export const bandFontSize = (
	role: "caption" | "hook",
	design: CaptionDesign,
	emPerAssSize: number,
): number => design.style.fontSize * (stackOf(design.layout, role)?.box.size ?? 1) * emPerAssSize;

const captionBlock = (
	caption: NonNullable<TextFrame["caption"]>,
	design: CaptionDesign,
	band: TextBand,
	emPerAssSize: number,
	{ longWords, lines }: TextFit,
): Node | undefined => {
	const entry = stackOf(design.layout, "caption");
	if (entry === undefined) return undefined;
	const { stack, box } = entry;
	const { fromScale, frames } = TEXT_MOTION.popIn;
	const scale = fromScale + (1 - fromScale) * entered(caption.age, frames);
	const { colours } = design.style;
	// The stack's bottom edge in frame rows; CSS `bottom` counts up from the band's last row.
	const edgeRow = FRAME.height - stack.edge;
	return styled(
		box.style,
		{
			position: "absolute",
			left: stack.left,
			right: stack.right,
			top: 0,
			bottom: band.top + band.height - edgeRow,
			alignContent: "flex-end",
			fontSize: bandFontSize("caption", design, emPerAssSize) * longWords.scale,
			transform: `scale(${scale.toFixed(4)})`,
			transformOrigin: "50% 100%",
		},
		caption.words.map((text, i) => ({
			text,
			colour: cssColour(i < caption.spoken ? colours.accent : colours.text),
			wordBreak: longWords.breaks.get(i),
		})),
		lines,
		design.look,
		OUTLINE.caption,
	);
};

const hookBlock = (
	hook: NonNullable<TextFrame["hook"]>,
	design: CaptionDesign,
	band: TextBand,
	emPerAssSize: number,
	{ longWords, lines }: TextFit,
): Node | undefined => {
	const entry = stackOf(design.layout, "hook");
	if (entry === undefined) return undefined;
	const { stack, box } = entry;
	const { distance, frames } = TEXT_MOTION.hookSlideIn;
	const progress = entered(hook.age, frames);
	return styled(
		box.style,
		{
			position: "absolute",
			left: stack.left,
			right: stack.right,
			// Band-relative; it starts `distance` above its place and slides down as it enters.
			top: stack.edge - band.top - distance * (1 - progress),
			bottom: 0,
			alignContent: "flex-start",
			fontSize: bandFontSize("hook", design, emPerAssSize) * longWords.scale,
			opacity: progress.toFixed(4),
		},
		// Word by word, so every wrapped line is centred, as with captions.
		wordsIn(hook.text).map((text, i) => ({
			text,
			colour: cssColour(design.style.colours.text),
			wordBreak: longWords.breaks.get(i),
		})),
		lines,
		design.look,
		OUTLINE.hook,
	);
};

const fontFamilyOf = (families: ReadonlyArray<string>): Style =>
	families.length === 0 ? {} : { fontFamily: families.map((f) => JSON.stringify(f)).join(", ") };

/** How each of a band's texts fits; left out while it's measured. */
export interface BandFit {
	readonly caption?: TextFit | undefined;
	readonly hook?: TextFit | undefined;
}

/**
 * The band's picture for one text state, in the caption font and its fallbacks; with no families,
 * in Takumi's built-in font.
 */
export const captionLayer = (
	state: TextFrame,
	design: CaptionDesign,
	band: TextBand,
	fonts: LayoutFonts,
	fit: BandFit = {},
): ContainerNode => ({
	type: "container",
	style: {
		position: "relative",
		width: FRAME.width,
		height: band.height,
		display: "flex",
		...fontFamilyOf(fonts.families),
		fontWeight: 700,
		lineHeight: LINE_HEIGHT,
	},
	children: [
		...(state.hook === undefined
			? []
			: [hookBlock(state.hook, design, band, fonts.emPerAssSize, fit.hook ?? UNFITTED)]),
		...(state.caption === undefined
			? []
			: [captionBlock(state.caption, design, band, fonts.emPerAssSize, fit.caption ?? UNFITTED)]),
	].filter((node): node is Node => node !== undefined),
});

// --- Slides and covers ---------------------------------------------------------------------

/** What a slide or cover is drawn from. */
export interface PictureDesign {
	readonly layout: Layout;
	readonly look: ResolvedLook;
	readonly text: BoxTexts;
	readonly size: { readonly width: number; readonly height: number };
	readonly photo: PicturePhoto | undefined;
	/** Each box's font families, in fallback order, by the font role it's drawn in. */
	readonly families: (box: Box) => ReadonlyArray<string>;
	/** The caption font's em, as a share of the size the look gives captions and hooks. */
	readonly emPerAssSize: number;
	/** How each box's text fits; left out while it's measured. */
	readonly fit?: (box: Box) => TextFit | undefined;
}

/**
 * A box's font size in pixels, before a long word shrinks it. Captions and hooks get the size a
 * draft draws them at, or words that fit there would measure as too wide.
 */
export const boxFontSize = (box: Box, design: PictureDesign): number =>
	box.size *
	design.look.textSize *
	(box.role === "caption" || box.role === "hook" ? design.emPerAssSize : 1);

/** Titles are bold; body text reads better at its regular weight. */
const weightOf = (box: Box): number => (box.role === "body" ? 400 : 700);

/** One box of a slide: its text, wrapped within the stack's width, in its style. */
export const pictureBox = (box: Box, design: PictureDesign): ContainerNode => {
	const text = design.text[box.role] ?? "";
	const { longWords, lines } = design.fit?.(box) ?? UNFITTED;
	const fontSize = boxFontSize(box, design) * longWords.scale;
	return styled(
		box.style,
		{
			display: "flex",
			flexDirection: "column",
			width: "100%",
			fontSize,
			fontWeight: weightOf(box),
			lineHeight: LINE_HEIGHT,
			...fontFamilyOf(design.families(box)),
		},
		wordsIn(text).map((word, i) => ({
			text: word,
			colour: cssColour(design.look.colours.text),
			wordBreak: longWords.breaks.get(i),
		})),
		lines,
		design.look,
		outlineWidth(fontSize),
		"by-text",
	);
};

const anchored = (stack: Stack): Style => {
	const sides = { position: "absolute", left: stack.left, right: stack.right } as const;
	if (stack.anchor === "top") return { ...sides, top: stack.edge };
	if (stack.anchor === "bottom") return { ...sides, bottom: stack.edge };
	// A frame-tall box moved down by `edge`, its text centred in it: the middle moves by `edge`,
	// as stackRows in domain/layouts.ts places it.
	return { ...sides, top: stack.edge, bottom: -stack.edge, justifyContent: "center" };
};

const scrimOf = (layout: Layout, look: ResolvedLook): ReadonlyArray<Node> =>
	layout.scrim === "none"
		? []
		: [
				{
					type: "container",
					style: {
						position: "absolute",
						left: 0,
						right: 0,
						[layout.scrim]: 0,
						height: `${SCRIM_REACH * 100}%`,
						backgroundImage: `linear-gradient(to ${layout.scrim}, rgba(0, 0, 0, 0), ${cssColour(look.colours.scrim)})`,
					},
					children: [],
				},
			];

/** A colour with its alpha made opaque: a picture has nothing behind it to show through. */
const opaque = (colour: string): string => cssColour(`${colour.slice(0, 7)}ff`);

/** A photo cropped to fill the picture, around its `position` (0–1 across and down). */
export const photoNode = (photo: PicturePhoto): Node => ({
	type: "image",
	src: photo.bytes,
	style: {
		position: "absolute",
		inset: 0,
		width: "100%",
		height: "100%",
		objectFit: "cover",
		objectPosition: `${100 * photo.position.x}% ${100 * photo.position.y}%`,
	},
});

const backgroundOf = (design: PictureDesign): ReadonlyArray<Node> =>
	design.layout.photo === "none" || design.photo === undefined ? [] : [photoNode(design.photo)];

/** A whole slide or cover: its photo or colour, the scrim, then each stack of text. */
export const pictureLayout = (design: PictureDesign): ContainerNode => ({
	type: "container",
	style: {
		position: "relative",
		display: "flex",
		width: design.size.width,
		height: design.size.height,
		// A missing photo shows as mid grey, so the text over it can still be judged.
		backgroundColor:
			design.layout.photo === "none" ? opaque(design.look.colours.background) : "#808080",
	},
	children: [
		...backgroundOf(design),
		...scrimOf(design.layout, design.look),
		...design.layout.stacks.map(
			(stack): Node => ({
				type: "container",
				style: {
					...anchored(stack),
					display: "flex",
					flexDirection: "column",
					rowGap: stack.gap ?? DEFAULT_GAP,
				},
				children: stack.boxes.map((box) => pictureBox(box, design)),
			}),
		),
	],
});

/** The layouts' own box styles, for a test that every one is drawn. */
export const BOX_STYLES: ReadonlyArray<BoxStyle> = ["outline", "boxed", "plain"];
