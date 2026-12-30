// The part of cover's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/cover.ts.

import { Schema } from "effect";
import { Finish } from "./beat-media.ts";

/** Where a cover's hook came from, in the order `hookOf` looks. */
export const HookSource = Schema.Literals(["text", "copy", "script"]);

export type HookSource = typeof HookSource.Type;

/** The picture under a cover's hook: a beat's image or clip, never the rendered draft. */
export const CoverPicture = Schema.Struct({
	beat: Schema.Int,
	/** The draft's frame it was taken at (`--at`); missing for the beat's picture as it is. */
	frame: Schema.optionalKey(Schema.Int),
	kind: Schema.Literals(["image", "clip"]),
	/** The image's or clip's hash when the cover was drawn. */
	sourceHash: Schema.String,
	/** Its world's grade, grain and glow when the cover was drawn; none, or a cover from before. */
	finish: Schema.optionalKey(Finish),
});

export type CoverPicture = typeof CoverPicture.Type;

export const Cover = Schema.Struct({
	/** Relative to the post folder: `covers/<platform>.png`. */
	file: Schema.String,
	hash: Schema.String,
	hook: Schema.String,
	hookFrom: HookSource,
	picture: CoverPicture,
	layout: Schema.String,
	/** How the text was drawn: the drawer, the look, the layout and the font files. */
	look: Schema.String,
	at: Schema.String,
});

export type Cover = typeof Cover.Type;

export const Covers = Schema.Struct({
	instagram: Schema.optionalKey(Cover),
	tiktok: Schema.optionalKey(Cover),
	youtube: Schema.optionalKey(Cover),
});

export type Covers = typeof Covers.Type;
