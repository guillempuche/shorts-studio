// The brand's look in brand.json: which font families titles, body text and captions use, the
// colours, the text size and corner radius, and the caption layout. Text is drawn only from font
// files, so a family named here must have a file (the data folder's `fonts/`, or a shipped one).

import type { Look } from "./manifest/look.ts";
import { DEFAULT_LOOK } from "./manifest/look-defaults.ts";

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
