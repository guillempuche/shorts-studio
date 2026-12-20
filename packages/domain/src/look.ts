import { fullHex } from "./manifest/resolved-look.ts"; // The brand's look in brand.json: which font families titles, body text and captions use, the

// colours, the text size and corner radius, and the caption layout. Text is drawn only from font
// files, so a family named here must have a file (the data folder's `fonts/`, or a shipped one).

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
