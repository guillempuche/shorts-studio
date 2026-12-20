// The brand look with its defaults filled in: every font, colour and size a renderer needs, from
// brand.json's look.

import type { Look } from "./look.ts";
import { DEFAULT_LOOK } from "./look-defaults.ts";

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
