// The part of look's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it stay in look.ts.

import { Schema } from "effect";
import { DEFAULT_LOOK, LOOK_LIMITS } from "./look-defaults.ts";

export const optional = <S extends Schema.Top>(schema: S, description: string) =>
	Schema.optionalKey(schema.annotate({ description }));

/** A family name. A comma would split ASS's style line, so it's refused. */
export const Family = Schema.String.check(Schema.isPattern(/^[^,]*[^,\s][^,]*$/)).annotate({
	description: 'A font family with a file in the data folder\'s fonts/ or shipped, e.g. "Inter".',
});

/** CSS hex: #rgb, #rgba, #rrggbb or #rrggbbaa. Lenient, since a typo drops all of brand.json. */
export const Colour = Schema.String.check(
	Schema.isPattern(/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i),
).annotate({ description: 'A colour as CSS hex, e.g. "#ffcc00" or "#000000b3".' });

export const roleFonts = {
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
