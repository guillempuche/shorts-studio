// `bold-outline`, the caption layout Takumi draws: the ASS look (white bold text, a black outline
// and a soft shadow, the highlight colour for spoken words), plus a pop-in for each caption and a
// slide-in for the hook. Positions and sizes come from direction.ts, as for ASS.
//
// Text only ever goes into text nodes, which Takumi never reads as markup.

import type { CaptionStyle } from "@shorts-studio/domain/captions";
import {
	CAPTION_LAYOUT,
	CAPTION_LIMITS,
	FRAME,
	HOOK_LAYOUT,
	TEXT_MOTION,
} from "@shorts-studio/domain/direction";
import type { TextFrame } from "@shorts-studio/domain/text-timeline";
import type { ContainerNode, NodeMetadata } from "@takumi-rs/core";

/** Bump when this layout draws differently: it's part of the draft's look. */
export const LAYOUT_VERSION = "bold-outline-1";

/** The rows of the frame text can reach. Even, since the blend is in 4:2:0. */
export interface TextBand {
	readonly top: number;
	readonly height: number;
}

/** The ASS template's outline widths and shadow, so both renderers look alike (captions.ts). */
const OUTLINE = { caption: 6, hook: 7 } as const;
const SHADOW = { offset: 2, colour: "rgba(0, 0, 0, 0.6)" } as const;
const LINE_HEIGHT = 1.2;
/**
 * libass sizes a font by its full height, CSS by its em (`emPerAssSize` in fonts.ts). Arial's
 * height is 1.117 em; it stands in for Takumi's built-in font, which has no file to read.
 */
export const ARIAL_EM_PER_ASS_SIZE = 2048 / 2288;
/** A wide bold letter, as a share of the font size: a generous guess at how lines wrap. */
const WIDE_LETTER_EM = 0.7;
/** Room below the caption block's last line for outline, shadow and descenders. */
const BELOW_CAPTION = 40;

const TEXT_WIDTH = FRAME.width - CAPTION_LAYOUT.marginLeft - CAPTION_LAYOUT.marginRight;
const CAPTION_BOTTOM = FRAME.height - CAPTION_LAYOUT.marginBottom;

const evenDown = (n: number): number => 2 * Math.floor(n / 2);
const evenUp = (n: number): number => 2 * Math.ceil(n / 2);

/**
 * The tallest a caption can be at `fontSize`: its longest text, wrapped at wide letters. Counted
 * at a full em per size unit, more than any font's real em, so the band never cuts text off.
 */
const tallestCaption = (fontSize: number): number => {
	const em = fontSize;
	const lines = Math.ceil((CAPTION_LIMITS.maxChars * WIDE_LETTER_EM * em) / TEXT_WIDTH);
	return lines * LINE_HEIGHT * em + 2 * OUTLINE.caption;
};

/**
 * From where the hook starts sliding in down to below the caption block, which grows up from
 * its bottom edge. A larger caption font raises the top; the frame bounds both ends.
 */
export const textBand = (style: CaptionStyle): TextBand => {
	const hookTop = HOOK_LAYOUT.marginTop - TEXT_MOTION.hookSlideIn.distance - OUTLINE.hook;
	const captionTop = CAPTION_BOTTOM - tallestCaption(style.fontSize);
	const top = Math.max(0, evenDown(Math.min(hookTop, captionTop)));
	const bottom = Math.min(FRAME.height, evenUp(CAPTION_BOTTOM + BELOW_CAPTION));
	return { top, height: bottom - top };
};

/** `&HAABBGGRR` (ASS, alpha 00 = opaque) as CSS, so both renderers use one colour. */
export const cssColour = (ass: string): string => {
	const hex = ass.replace(/^&H/i, "").padStart(8, "0");
	const [a, b, g, r] = [0, 2, 4, 6].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
	return `rgba(${r}, ${g}, ${b}, ${(255 - (a as number)) / 255})`;
};

const HIGHLIGHT = cssColour(CAPTION_LAYOUT.highlightColour);
const WHITE = "#ffffff";
const BLACK = "#000000";

/** How far an entrance has got, eased out: 0 on its first frame, 1 once settled. */
const entered = (age: number, frames: number): number => {
	const t = Math.min(1, age / frames);
	return 1 - (1 - t) ** 2;
};

type Style = NonNullable<NodeMetadata["style"]>;

/**
 * One block of text drawn twice in the same place: first as its outline and shadow, then filled
 * on top. Takumi draws a stroke over the letters (`paint-order` is ignored), which would thin
 * them, so the outline gets its own layer underneath.
 */
/** The first letter with a direction, of a script read right to left (Arabic, Hebrew…). */
const RIGHT_TO_LEFT_START =
	/^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** Whether text reads right to left, by its first letter, as the Unicode bidi rules decide. */
export const readsRightToLeft = (text: string): boolean => RIGHT_TO_LEFT_START.test(text);

const outlined = (
	box: Style,
	words: ReadonlyArray<{ readonly text: string; readonly colour: string }>,
	outline: number,
): ContainerNode => {
	const rightToLeft = readsRightToLeft(words.map((word) => word.text).join(" "));
	const layer = (fill: "outline" | "letters"): ContainerNode => ({
		type: "container",
		style: {
			position: "absolute",
			inset: 0,
			display: "flex",
			// Words as flex items, so each can take its own colour. Takumi orders neither flex items
			// nor inline runs right to left, so right-to-left text reverses the row: the first word
			// on the right, and lines still filling from the top. Lines wrap greedily, not balanced.
			flexDirection: rightToLeft ? "row-reverse" : "row",
			flexWrap: "wrap",
			justifyContent: "center",
			alignContent: "inherit",
			columnGap: "0.25em",
			...(fill === "outline"
				? {
						// A stroke straddles the letters' edge; the letters layer covers its inner half.
						WebkitTextStroke: `${2 * outline}px ${BLACK}`,
						textShadow: `${SHADOW.offset}px ${SHADOW.offset}px 0 ${SHADOW.colour}`,
					}
				: {}),
		},
		children: words.map((word) => ({
			type: "text",
			text: word.text,
			style: { color: fill === "outline" ? BLACK : word.colour },
		})),
	});
	return { type: "container", style: box, children: [layer("outline"), layer("letters")] };
};

/** The fonts a layout draws with: families in fallback order, and the caption font's size scale. */
export interface LayoutFonts {
	/** Empty: Takumi's built-in font. */
	readonly families: ReadonlyArray<string>;
	readonly emPerAssSize: number;
}

const captionBlock = (
	caption: NonNullable<TextFrame["caption"]>,
	style: CaptionStyle,
	band: TextBand,
	emPerAssSize: number,
): ContainerNode => {
	const { fromScale, frames } = TEXT_MOTION.popIn;
	const scale = fromScale + (1 - fromScale) * entered(caption.age, frames);
	return outlined(
		{
			position: "absolute",
			left: CAPTION_LAYOUT.marginLeft,
			right: CAPTION_LAYOUT.marginRight,
			top: 0,
			bottom: band.top + band.height - CAPTION_BOTTOM,
			alignContent: "flex-end",
			fontSize: style.fontSize * emPerAssSize,
			transform: `scale(${scale.toFixed(4)})`,
			transformOrigin: "50% 100%",
		},
		caption.words.map((text, i) => ({ text, colour: i < caption.spoken ? HIGHLIGHT : WHITE })),
		OUTLINE.caption,
	);
};

const hookBlock = (
	hook: NonNullable<TextFrame["hook"]>,
	band: TextBand,
	emPerAssSize: number,
): ContainerNode => {
	const { distance, frames } = TEXT_MOTION.hookSlideIn;
	const progress = entered(hook.age, frames);
	return outlined(
		{
			position: "absolute",
			left: CAPTION_LAYOUT.marginLeft,
			right: CAPTION_LAYOUT.marginRight,
			top: HOOK_LAYOUT.marginTop - band.top - distance * (1 - progress),
			bottom: 0,
			alignContent: "flex-start",
			fontSize: HOOK_LAYOUT.fontSize * emPerAssSize,
			opacity: progress.toFixed(4),
		},
		// Word by word, so every wrapped line is centred, as with captions.
		hook.text.split(/\s+/).map((text) => ({ text, colour: WHITE })),
		OUTLINE.hook,
	);
};

/**
 * The band's picture for one text state, in the caption font and its fallbacks; with no families,
 * in Takumi's built-in font.
 */
export const textLayout = (
	state: TextFrame,
	style: CaptionStyle,
	band: TextBand,
	fonts: LayoutFonts,
): ContainerNode => ({
	type: "container",
	style: {
		position: "relative",
		width: FRAME.width,
		height: band.height,
		display: "flex",
		...(fonts.families.length === 0
			? {}
			: { fontFamily: fonts.families.map((family) => JSON.stringify(family)).join(", ") }),
		fontWeight: 700,
		lineHeight: LINE_HEIGHT,
	},
	children: [
		...(state.hook === undefined ? [] : [hookBlock(state.hook, band, fonts.emPerAssSize)]),
		...(state.caption === undefined
			? []
			: [captionBlock(state.caption, style, band, fonts.emPerAssSize)]),
	],
});
