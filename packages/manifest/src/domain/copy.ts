// The part of copy's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it are in packages/domain/src/copy.ts.

import { Schema } from "effect";

/** A hashtag without its `#`: letters, marks, digits and underscores, as the platforms link them. */
export const Hashtag = Schema.String.check(
	Schema.isPattern(/^[\p{L}\p{M}\p{N}_]+$/u, {
		message: "a hashtag is one word of letters, digits and _, stored without its #",
	}),
);

export const sharedFields = {
	/** The cover's text; the `cover` change reads it. Not the draft's title (`script.hook`). */
	hook: Schema.optionalKey(Schema.String),
	description: Schema.optionalKey(Schema.String),
	hashtags: Schema.optionalKey(Schema.Array(Hashtag)),
	/** The call to action, pasted after the description. */
	cta: Schema.optionalKey(Schema.String),
};

export const SocialCopy = Schema.Struct(sharedFields);

export const YoutubeCopy = Schema.Struct({
	/** The Short's title, which YouTube asks for on upload. */
	title: Schema.optionalKey(Schema.String),
	...sharedFields,
});

export const PostCopy = Schema.Struct({
	instagram: Schema.optionalKey(SocialCopy),
	tiktok: Schema.optionalKey(SocialCopy),
	youtube: Schema.optionalKey(YoutubeCopy),
});

export type PostCopy = typeof PostCopy.Type;
