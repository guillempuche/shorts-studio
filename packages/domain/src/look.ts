// The brand's look in brand.json: which font families titles, body text and captions use, the
// colours, the text size and corner radius, and the caption layout. Text is drawn only from font
// files, so a family named here must have a file (the data folder's `fonts/`, or a shipped one).

import { Schema } from "effect";
import { DEFAULT_LOOK, LOOK_LIMITS } from "./render/numbers.ts";

const optional = <S extends Schema.Top>(schema: S, description: string) =>
	Schema.optionalKey(schema.annotate({ description }));

/** A family name. A comma would split ASS's style line, so it's refused. */
const Family = Schema.String.check(Schema.isPattern(/^[^,]*[^,\s][^,]*$/)).annotate({
	description: 'A font family with a file in the data folder\'s fonts/ or shipped, e.g. "Inter".',
});

/** CSS hex: #rgb, #rgba, #rrggbb or #rrggbbaa. Lenient, since a typo drops all of brand.json. */
const Colour = Schema.String.check(
	Schema.isPattern(/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i),
).annotate({ description: 'A colour as CSS hex, e.g. "#ffcc00" or "#000000b3".' });

const roleFonts = {
	captions: optional(Family, `Captions and the hook. Default "${DEFAULT_LOOK.fonts.captions}".`),
	titles: optional(Family, `Slide and cover titles. Default "${DEFAULT_LOOK.fonts.titles}".`),
	body: optional(Family, `Slide body text. Default "${DEFAULT_LOOK.fonts.body}".`),
};

export const Look = Schema.Struct({
	fonts: optional(Schema.Struct(roleFonts), "Font families, by what they write."),
	colours: optional(
		Schema.Struct({
			text: optional(Colour, `Text. Default ${DEFAULT_LOOK.colours.text}.`),
			accent: optional(
				Colour,
				`Words as they're spoken (captions.highlight), and accents. Default ${DEFAULT_LOOK.colours.accent}.`,
			),
			background: optional(
				Colour,
				`Behind boxed text, and text-only slides. Default ${DEFAULT_LOOK.colours.background}.`,
			),
			scrim: optional(
				Colour,
				`The dark gradient behind text over a photo. Default ${DEFAULT_LOOK.colours.scrim}.`,
			),
		}),
		"Colours.",
	),
	textSize: optional(
		Schema.Finite.check(Schema.isBetween(LOOK_LIMITS.textSize)),
		`Caption size in pixels on the 1080×1920 frame; titles and body text scale with it. Default ${DEFAULT_LOOK.textSize}.`,
	),
	cornerRadius: optional(
		Schema.Finite.check(Schema.isBetween(LOOK_LIMITS.cornerRadius)),
		`Corner radius of boxes, in pixels. Default ${DEFAULT_LOOK.cornerRadius}.`,
	),
	captionLayout: optional(
		Schema.String,
		`The caption layout: one \`layout list\` shows. Default "${DEFAULT_LOOK.captionLayout}".`,
	),
	coverLayout: optional(
		Schema.String,
		`The cover layout \`cover render\` draws in: one \`layout list\` shows. Default "${DEFAULT_LOOK.coverLayout}".`,
	),
});
export type Look = typeof Look.Type;

/** What a font is for: each names one family in the look. */
export type FontRole = keyof typeof DEFAULT_LOOK.fonts;

/** The look with every default filled in, colours as `#rrggbbaa`. */
export interface ResolvedLook {
	readonly fonts: { readonly [Role in FontRole]: string };
	readonly colours: { readonly [Name in keyof typeof DEFAULT_LOOK.colours]: string };
	readonly textSize: number;
	readonly cornerRadius: number;
	readonly captionLayout: string;
	readonly coverLayout: string;
}

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` as `#rrggbbaa`, lower case. */
export const fullHex = (colour: string): string => {
	const hex = colour.slice(1).toLowerCase();
	const long = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
	return `#${long.length === 6 ? `${long}ff` : long}`;
};

const channels = (colour: string): readonly [number, number, number, number] => {
	const hex = fullHex(colour);
	const at = (i: number) => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
	return [at(0), at(1), at(2), at(3)];
};

/** A colour as CSS `rgba()`, for Takumi. */
export const cssColour = (colour: string): string => {
	const [r, g, b, a] = channels(colour);
	return `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(4))})`;
};

/** A colour as ASS `&HAABBGGRR`, where alpha 00 is opaque. */
export const assColour = (colour: string): string => {
	const [r, g, b, a] = channels(colour);
	const byte = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
	return `&H${byte(255 - a)}${byte(b)}${byte(g)}${byte(r)}`;
};

/** brand.json's look over the defaults. */
export const resolveLook = (look: Look | undefined): ResolvedLook => ({
	fonts: { ...DEFAULT_LOOK.fonts, ...look?.fonts },
	colours: {
		text: fullHex(look?.colours?.text ?? DEFAULT_LOOK.colours.text),
		accent: fullHex(look?.colours?.accent ?? DEFAULT_LOOK.colours.accent),
		background: fullHex(look?.colours?.background ?? DEFAULT_LOOK.colours.background),
		scrim: fullHex(look?.colours?.scrim ?? DEFAULT_LOOK.colours.scrim),
	},
	textSize: look?.textSize ?? DEFAULT_LOOK.textSize,
	cornerRadius: look?.cornerRadius ?? DEFAULT_LOOK.cornerRadius,
	captionLayout: look?.captionLayout ?? DEFAULT_LOOK.captionLayout,
	coverLayout: look?.coverLayout ?? DEFAULT_LOOK.coverLayout,
});
