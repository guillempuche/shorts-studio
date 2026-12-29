// Layouts: where text goes on a caption frame, a carousel slide or a cover, and how it's styled.
//
// A layout is data, not code: stacks of text boxes anchored to an edge, each with a font role, a
// size, one of a few tested styles and a most lines. One drawing function per style draws them
// (packages/providers/src/takumi-layout.ts), so neither an agent nor a fork writes CSS. Forks add
// their own as JSON in the data folder's `layouts/`, checked by the same Schema.

import { Schema } from "effect";
import { FRAME } from "./manifest/numbers.ts";
import type { FontRole } from "./manifest/resolved-look.ts";
import { CAPTION_LAYOUT, COVER } from "./render/numbers.ts";
import { HOOK_LAYOUT } from "./story/numbers.ts";

/** Lines are this many font sizes apart, in every layout. */
export const LINE_HEIGHT = 1.2;

/**
 * How each style draws past its letters, shared by the drawer and the checks of where text lands.
 * The outline widths are the ASS template's, at caption size, so both renderers look alike.
 */
export const OUTLINE = { caption: 6, hook: 7 } as const;
/** A shadow's offset right and down, in pixels. */
export const SHADOW_OFFSET = 2;
/** Around boxed text, in ems. */
export const BOX_PADDING = { block: 0.2, inline: 0.45 } as const;

/** The outline's width around text of `fontSize`, in proportion to the caption's. */
export const outlineWidth = (fontSize: number): number =>
	Math.round((OUTLINE.caption * fontSize) / CAPTION_LAYOUT.fontSize);

/** Narrowest a stack's text may be, so a word still fits on a line. */
const MIN_TEXT_WIDTH = 400;

const described = <S extends Schema.Top>(schema: S, description: string) =>
	schema.annotate({ description });

const Pixels = (maximum: number, description: string) =>
	described(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })), description);

export const BoxRole = Schema.Literals(["caption", "hook", "title", "body"]);
export type BoxRole = typeof BoxRole.Type;

export const BoxStyle = Schema.Literals(["outline", "boxed", "plain"]);
export type BoxStyle = typeof BoxStyle.Type;

export const Box = Schema.Struct({
	role: described(BoxRole, "The text it holds."),
	font: described(
		Schema.Literals(["captions", "titles", "body"]),
		"Which of the look's font families it's drawn in.",
	),
	size: described(
		Schema.Finite.check(Schema.isBetween({ minimum: 0.25, maximum: 3 })),
		"Its font size, as a multiple of the look's text size.",
	),
	style: described(
		BoxStyle,
		"outline: bold with a dark outline; boxed: on a rounded box in the background colour; plain: bold, no outline.",
	),
	maxLines: described(
		Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
		"Most lines its text may take; more is an overflow.",
	),
});
export type Box = typeof Box.Type;

export const Stack = Schema.Struct({
	anchor: described(
		Schema.Literals(["top", "middle", "bottom"]),
		"The edge the stack hangs from; from the middle it's centred.",
	),
	edge: Pixels(FRAME.height, "Distance from that edge, in pixels (from the middle: downwards)."),
	left: Pixels(FRAME.width / 2, "Margin on the left, in pixels."),
	right: Pixels(FRAME.width / 2, "Margin on the right, in pixels."),
	gap: Schema.optionalKey(Pixels(200, "Space between its boxes, in pixels. Default 24.")),
	boxes: described(
		Schema.Array(Box).check(Schema.isBetweenLength(1, 3)),
		"Its text boxes, top to bottom.",
	),
});
export type Stack = typeof Stack.Type;

export const LayoutKind = Schema.Literals(["caption", "slide", "cover"]);
export type LayoutKind = typeof LayoutKind.Type;

export const Layout = Schema.Struct({
	name: described(
		Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,39}$/)),
		"Lower case letters, digits and dashes, as commands and slides name it.",
	),
	kind: described(LayoutKind, "What it draws: video captions, a carousel slide or a cover."),
	description: described(Schema.String, "What it looks like, for whoever picks it."),
	photo: described(
		Schema.Literals(["full", "none"]),
		"full: the picture fills the frame; none: the background colour.",
	),
	scrim: described(
		Schema.Literals(["none", "top", "bottom"]),
		"A dark gradient from that edge, so text over a photo stays readable.",
	),
	stacks: described(
		Schema.Array(Stack).check(Schema.isBetweenLength(1, 3)),
		"Where the text goes.",
	),
});
export type Layout = typeof Layout.Type;

/** The only boxes each kind takes. */
const ALLOWED_ROLES: { readonly [Kind in LayoutKind]: ReadonlyArray<BoxRole> } = {
	caption: ["caption", "hook"],
	slide: ["title", "body"],
	cover: ["title"],
};
/** The boxes each kind needs, one of each. */
const REQUIRED_ROLES: { readonly [Kind in LayoutKind]: ReadonlyArray<BoxRole> } = {
	caption: ["caption", "hook"],
	slide: ["title"],
	cover: ["title"],
};

/** Space between a stack's boxes when it sets no `gap`: measured and drawn alike. */
export const DEFAULT_GAP = 24;

/** The most a box's text can take, in pixels, at `textSize`: a full em per size unit. */
export const boxHeight = (box: Box, textSize: number): number =>
	Math.ceil(box.maxLines * LINE_HEIGHT * box.size * textSize);

/** The width a stack's text has on a picture of `width`. */
export const stackWidth = (stack: Stack, width: number): number => width - stack.left - stack.right;

/** The width a line of `box`'s text has at `fontSize`, in a stack `width` wide. */
export const textRoom = (box: Box, width: number, fontSize: number): number =>
	width - (box.style === "boxed" ? 2 * BOX_PADDING.inline * fontSize : 0);

/** A box as it's drawn: its lines, and its text's size as a share of the box's own. */
export interface DrawnBox {
	readonly lines: number;
	readonly scale: number;
}

/** The most a stack's boxes take, gaps included. */
export const stackHeight = (stack: Stack, textSize: number): number =>
	stack.boxes.reduce((sum, box) => sum + boxHeight(box, textSize), 0) +
	(stack.boxes.length - 1) * (stack.gap ?? DEFAULT_GAP);

/** Where a stack `stackPixels` high sits on a frame of `frameHeight`, by its anchor and edge. */
const rowsOf = (
	stack: Stack,
	stackPixels: number,
	frameHeight: number,
): { readonly top: number; readonly bottom: number } => {
	if (stack.anchor === "top") return { top: stack.edge, bottom: stack.edge + stackPixels };
	if (stack.anchor === "bottom")
		return { top: frameHeight - stack.edge - stackPixels, bottom: frameHeight - stack.edge };
	const middle = frameHeight / 2 + stack.edge;
	return { top: middle - stackPixels / 2, bottom: middle + stackPixels / 2 };
};

/** Rows a stack can reach on a frame of `frameHeight`: its top and bottom. */
export const stackRows = (
	stack: Stack,
	textSize: number,
	frameHeight: number,
): { readonly top: number; readonly bottom: number } =>
	rowsOf(stack, stackHeight(stack, textSize), frameHeight);

/** A box's height once drawn: boxed text adds its box's padding. */
const drawnBoxHeight = (box: Box, { lines, scale }: DrawnBox, textSize: number): number => {
	const fontSize = box.size * textSize * scale;
	const padding = box.style === "boxed" ? 2 * BOX_PADDING.block * fontSize : 0;
	return lines * LINE_HEIGHT * fontSize + padding;
};

/** How far a box's drawing reaches above and below its rows: an outline's stroke, a shadow. */
const inkOf = (box: Box, textSize: number): { readonly above: number; readonly below: number } => {
	if (box.style === "boxed") return { above: 0, below: 0 };
	const outline = box.style === "outline" ? outlineWidth(box.size * textSize) : 0;
	return { above: outline, below: outline + SHADOW_OFFSET };
};

/**
 * Rows a stack's drawing takes when its boxes are drawn as `drawn` says (in box order, as
 * `LayoutDrawer.measure` lists them), outline and shadow included: where text really lands, not
 * where it could.
 */
export const drawnRows = (
	stack: Stack,
	drawn: ReadonlyArray<DrawnBox>,
	textSize: number,
	frameHeight: number,
): { readonly top: number; readonly bottom: number } => {
	// A box `drawn` doesn't list is taken as full, as `stackHeight` does.
	const boxes = stack.boxes.map((box, i) => ({
		box,
		asDrawn: drawn[i] ?? { lines: box.maxLines, scale: 1 },
	}));
	const drawnHeight =
		boxes.reduce((sum, { box, asDrawn }) => sum + drawnBoxHeight(box, asDrawn, textSize), 0) +
		(stack.boxes.length - 1) * (stack.gap ?? DEFAULT_GAP);
	const rows = rowsOf(stack, drawnHeight, frameHeight);
	const ink = boxes.map(({ box, asDrawn }) => inkOf(box, textSize * asDrawn.scale));
	return {
		top: rows.top - Math.max(...ink.map((reach) => reach.above)),
		bottom: rows.bottom + Math.max(...ink.map((reach) => reach.below)),
	};
};

/** Pixels from each edge of a picture that text should keep out of. */
export interface ClearEdges {
	readonly top: number;
	readonly bottom: number;
	readonly left: number;
	readonly right: number;
}

/** How far a stack at `rows` reaches into each of `clear`'s edges on a frame of `frameHeight`; 0 or less is clear. */
export const reachInto = (
	stack: Stack,
	rows: { readonly top: number; readonly bottom: number },
	clear: ClearEdges,
	frameHeight: number,
): ClearEdges => ({
	top: clear.top - rows.top,
	bottom: rows.bottom - (frameHeight - clear.bottom),
	left: clear.left - stack.left,
	right: clear.right - stack.right,
});

/**
 * Video text slides in from the top and pops up from the bottom (TEXT_MOTION), and the band it's
 * drawn in is worked out that way, so a caption layout's hook hangs alone from the top and its
 * captions alone from the bottom.
 */
const CAPTION_PLACES: { readonly [Role in "hook" | "caption"]: Stack["anchor"] } = {
	hook: "top",
	caption: "bottom",
};

const captionPlaceProblems = (layout: Layout): ReadonlyArray<string> =>
	layout.kind !== "caption"
		? []
		: layout.stacks.flatMap((stack, i) =>
				stack.boxes.flatMap((box) => {
					const place = CAPTION_PLACES[box.role as keyof typeof CAPTION_PLACES];
					if (place === undefined) return [];
					if (stack.anchor !== place || stack.boxes.length > 1) {
						return [`stack ${i + 1}: the ${box.role} box hangs alone from the ${place}`];
					}
					return [];
				}),
			);

/**
 * What's wrong with a layout's shape, before anything is drawn: boxes its kind doesn't take or
 * lacks, and stacks that would leave the frame at `textSize`. Empty when it's sound.
 */
export const layoutShapeProblems = (
	layout: Layout,
	textSize: number,
	size: { readonly width: number; readonly height: number },
): ReadonlyArray<string> => {
	const roles = layout.stacks.flatMap((stack) => stack.boxes.map((box) => box.role));
	const problems: Array<string> = [];
	for (const role of roles) {
		if (!ALLOWED_ROLES[layout.kind].includes(role)) {
			problems.push(`a ${layout.kind} layout has no ${role} box`);
		}
	}
	for (const role of REQUIRED_ROLES[layout.kind]) {
		const count = roles.filter((r) => r === role).length;
		if (count !== 1) problems.push(`a ${layout.kind} layout needs one ${role} box, not ${count}`);
	}
	problems.push(...captionPlaceProblems(layout));
	layout.stacks.forEach((stack, i) => {
		if (size.width - stack.left - stack.right < MIN_TEXT_WIDTH) {
			problems.push(`stack ${i + 1} leaves less than ${MIN_TEXT_WIDTH} px for text`);
		}
		const { top, bottom } = stackRows(stack, textSize, size.height);
		if (top < 0 || bottom > size.height) {
			const over = Math.ceil(Math.max(-top, bottom - size.height));
			problems.push(
				`stack ${i + 1} reaches ${over} px past the ${size.width}×${size.height} frame`,
			);
		}
	});
	return problems;
};

/** The font family role of each box role, in the shipped layouts. */
const FONT: { readonly [Role in BoxRole]: FontRole } = {
	caption: "captions",
	hook: "captions",
	title: "titles",
	body: "body",
};

/** Captions and the hook where ASS has always put them (render/numbers.ts), in `style`. */
const captionLayout = (name: string, style: BoxStyle, description: string): Layout => ({
	name,
	kind: "caption",
	description,
	photo: "full",
	scrim: "none",
	stacks: [
		{
			anchor: "top",
			edge: HOOK_LAYOUT.marginTop,
			left: CAPTION_LAYOUT.marginLeft,
			right: CAPTION_LAYOUT.marginRight,
			boxes: [
				{
					role: "hook",
					font: FONT.hook,
					size: HOOK_LAYOUT.fontSize / CAPTION_LAYOUT.fontSize,
					style,
					maxLines: 3,
				},
			],
		},
		{
			anchor: "bottom",
			edge: CAPTION_LAYOUT.marginBottom,
			left: CAPTION_LAYOUT.marginLeft,
			right: CAPTION_LAYOUT.marginRight,
			boxes: [{ role: "caption", font: FONT.caption, size: 1, style, maxLines: 3 }],
		},
	],
});

/**
 * Title over body, as a slide shows them. Most lines hold the longest title and body
 * (TEXT_LIMITS) at these sizes, as `layout check` measures them.
 */
const slideText = (title: Box["size"], body: Box["size"], style: BoxStyle, titleLines = 3) =>
	[
		{ role: "title", font: FONT.title, size: title, style, maxLines: titleLines },
		{ role: "body", font: FONT.body, size: body, style, maxLines: 6 },
	] as const;

const SLIDE_MARGIN = 80;
/** Clear of the platforms' top and bottom interface on a 9:16 slide. */
const SLIDE_EDGE = 280;

/** The layouts shorts-studio ships, each drawn in tests against reference pictures. */
export const SHIPPED_LAYOUTS: ReadonlyArray<Layout> = [
	captionLayout(
		"bold-outline",
		"outline",
		"White bold captions with a dark outline above the bottom interface; the hook near the top.",
	),
	captionLayout(
		"boxed",
		"boxed",
		"Captions and the hook on rounded boxes in the look's background colour.",
	),
	{
		name: "photo-bottom",
		kind: "slide",
		description: "The photo fills the slide; title and body at the bottom over a dark gradient.",
		photo: "full",
		scrim: "bottom",
		stacks: [
			{
				anchor: "bottom",
				edge: SLIDE_EDGE,
				left: SLIDE_MARGIN,
				right: SLIDE_MARGIN,
				boxes: slideText(0.9, 0.55, "plain"),
			},
		],
	},
	{
		name: "photo-top",
		kind: "slide",
		description: "The photo fills the slide; title and body at the top over a dark gradient.",
		photo: "full",
		scrim: "top",
		stacks: [
			{
				anchor: "top",
				edge: SLIDE_EDGE,
				left: SLIDE_MARGIN,
				right: SLIDE_MARGIN,
				boxes: slideText(0.9, 0.55, "plain"),
			},
		],
	},
	{
		name: "text-only",
		kind: "slide",
		description: "No photo: title and body centred on the look's background colour.",
		photo: "none",
		scrim: "none",
		stacks: [
			{
				anchor: "middle",
				edge: 0,
				left: SLIDE_MARGIN,
				right: SLIDE_MARGIN,
				boxes: slideText(1, 0.6, "plain", 4),
			},
		],
	},
	{
		name: "cover-hook",
		kind: "cover",
		description: "The photo fills the cover; a large outlined title near the top.",
		photo: "full",
		scrim: "top",
		stacks: [
			{
				anchor: "top",
				edge: SLIDE_EDGE,
				left: SLIDE_MARGIN,
				right: SLIDE_MARGIN,
				boxes: [{ role: "title", font: FONT.title, size: 1.3, style: "outline", maxLines: 5 }],
			},
		],
	},
];

/** The frame sizes a layout of `kind` is drawn at. */
export const sizesOf = (
	kind: LayoutKind,
	slideSizes: ReadonlyArray<{ readonly width: number; readonly height: number }>,
): ReadonlyArray<{ readonly width: number; readonly height: number }> => {
	if (kind === "caption") return [{ width: FRAME.width, height: FRAME.height }];
	if (kind === "cover") return [COVER.size];
	return slideSizes;
};

/** The one box of `role` in `layout`, if it has one. */
export const boxOf = (layout: Layout, role: BoxRole): Box | undefined =>
	layout.stacks.flatMap((stack) => stack.boxes).find((box) => box.role === role);
