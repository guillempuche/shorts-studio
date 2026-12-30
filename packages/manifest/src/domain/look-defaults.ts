// The brand look's defaults and limits: what brand.json's look is when it says nothing, and how far
// its sizes may go. brand.json is a settings file every context reads, so they live with it.

// --- The brand's look (brand.json `look`; docs/research/captions.md) ----------------------

/**
 * The look when brand.json doesn't set it: the shipped Inter, white text with a yellow highlight
 * (the karaoke colour captions have always had), and the caption size above.
 */
export const DEFAULT_LOOK = {
	fonts: { captions: "Inter", titles: "Inter", body: "Inter" },
	colours: {
		text: "#ffffffff",
		accent: "#ffff00ff",
		/** Behind `boxed` text. */
		background: "#000000cc",
		/** The dark gradient behind text over a photo. */
		scrim: "#000000b3",
	},
	textSize: 80,
	cornerRadius: 24,
	captionLayout: "bold-outline",
	coverLayout: "cover-hook",
} as const;

/** Bounds that keep any layout's text inside the frame. */
export const LOOK_LIMITS = {
	textSize: { minimum: 32, maximum: 160 },
	cornerRadius: { minimum: 0, maximum: 120 },
} as const;
