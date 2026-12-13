// A post's copy: the text each platform shows beside the video, set with `copy set`.
//
// Each platform has its own fields: `copy set` refuses a field a platform doesn't take (a title
// on Instagram). Copy is no output's input: changing it never makes a draft stale.
//
// The platforms' limits only warn. They change without notice and the sources disagree
// (docs/research/platform-copy.md), and a refusal on a stale number would block a posting day.

import { Schema } from "effect";
import { HOOK_LAYOUT } from "./story/numbers.ts";

export const CopyPlatform = Schema.Literals(["instagram", "tiktok", "youtube"]);
export type CopyPlatform = typeof CopyPlatform.Type;

/** A hashtag without its `#`: letters, marks, digits and underscores, as the platforms link them. */
export const Hashtag = Schema.String.check(
	Schema.isPattern(/^[\p{L}\p{M}\p{N}_]+$/u, {
		message: "a hashtag is one word of letters, digits and _, stored without its #",
	}),
);

const sharedFields = {
	/** The cover's text; the `cover` change reads it. Not the draft's title (`script.hook`). */
	hook: Schema.optionalKey(Schema.String),
	description: Schema.optionalKey(Schema.String),
	hashtags: Schema.optionalKey(Schema.Array(Hashtag)),
	/** The call to action, pasted after the description. */
	cta: Schema.optionalKey(Schema.String),
};

const SocialCopy = Schema.Struct(sharedFields);
const YoutubeCopy = Schema.Struct({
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

/** One platform's copy, whichever it is: YouTube's fields are a superset of the others'. */
export type PlatformCopy = typeof YoutubeCopy.Type;

/** Each platform's limits. Sources and the date they were read: docs/research/platform-copy.md. */
export const COPY_LIMITS: Readonly<
	Record<
		CopyPlatform,
		{ readonly caption: number; readonly hashtags: number; readonly title?: number }
	>
> = {
	instagram: { caption: 2200, hashtags: 5 },
	tiktok: { caption: 2200, hashtags: 5 },
	youtube: { caption: 5000, hashtags: 60, title: 100 },
};

export const PLATFORM_NAMES: Readonly<Record<CopyPlatform, string>> = {
	instagram: "Instagram",
	tiktok: "TikTok",
	youtube: "YouTube",
};

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Characters as a reader sees them: an emoji with a skin tone counts once. */
export const lengthOf = (text: string): number => [...segmenter.segment(text)].length;

const wordsOf = (text: string): number => text.split(/\s+/u).filter((word) => word !== "").length;

/** The text pasted under the video: description, call to action, then the hashtags. */
export const captionOf = (copy: PlatformCopy): string =>
	[copy.description, copy.cta, copy.hashtags?.map((tag) => `#${tag}`).join(" ")]
		.filter((part): part is string => part !== undefined && part !== "")
		.join("\n\n");

/** What goes over the platform's limits, in words; empty when nothing does. */
export const copyWarnings = (platform: CopyPlatform, copy: PlatformCopy): ReadonlyArray<string> => {
	const limits = COPY_LIMITS[platform];
	const name = PLATFORM_NAMES[platform];
	const warnings: Array<string> = [];

	const captionLength = lengthOf(captionOf(copy));
	if (captionLength > limits.caption) {
		warnings.push(
			`${name}'s caption is ${captionLength} characters; it shows at most ${limits.caption}.`,
		);
	}

	const hashtagCount = copy.hashtags?.length ?? 0;
	if (hashtagCount > limits.hashtags) {
		warnings.push(`${name} gets ${hashtagCount} hashtags; it uses at most ${limits.hashtags}.`);
	}

	const titleLength = copy.title === undefined ? 0 : lengthOf(copy.title);
	if (limits.title !== undefined && titleLength > limits.title) {
		warnings.push(
			`${name}'s title is ${titleLength} characters; it shows at most ${limits.title}.`,
		);
	}

	const hookWords = copy.hook === undefined ? 0 : wordsOf(copy.hook);
	if (hookWords > HOOK_LAYOUT.maxWords) {
		warnings.push(
			`${name}'s hook has ${hookWords} words; a cover reads best with ${HOOK_LAYOUT.minWords}–${HOOK_LAYOUT.maxWords}.`,
		);
	}

	return warnings;
};

/** Each platform that has copy, in a fixed order, with its copy. */
export const platformsOf = (copy: PostCopy): ReadonlyArray<readonly [CopyPlatform, PlatformCopy]> =>
	CopyPlatform.literals.flatMap((platform) => {
		const one = copy[platform];
		return one === undefined ? [] : [[platform, one] as const];
	});

/** Every platform's warnings, in a fixed order. */
export const warningsOf = (copy: PostCopy | undefined): ReadonlyArray<string> =>
	platformsOf(copy ?? {}).flatMap(([platform, one]) => copyWarnings(platform, one));

/** `copy.md`: one section per platform, with the text exactly as it's pasted. */
export const copyMarkdown = (copy: PostCopy): string =>
	platformsOf(copy)
		.map(([platform, one]) =>
			[
				`## ${PLATFORM_NAMES[platform]}`,
				...(one.title === undefined ? [] : [`Title: ${one.title}`]),
				...(one.hook === undefined ? [] : [`Cover hook: ${one.hook}`]),
				"",
				captionOf(one),
			].join("\n"),
		)
		.join("\n\n")
		.concat("\n");

/**
 * Hashtags as given (with or without `#`), checked and cleaned: repeats that differ only in case
 * are dropped, keeping the first. `bad` holds the ones that aren't single words.
 */
export const cleanHashtags = (
	given: ReadonlyArray<string>,
): { readonly tags: ReadonlyArray<string>; readonly bad: ReadonlyArray<string> } => {
	const isHashtag = Schema.is(Hashtag);
	const seen = new Set<string>();
	const tags: Array<string> = [];
	const bad: Array<string> = [];
	for (const raw of given) {
		// One form per letter, so "é" typed two ways is one hashtag.
		const tag = raw.normalize("NFC").trim().replace(/^#/u, "");
		if (!isHashtag(tag)) {
			bad.push(raw);
			continue;
		}
		const key = tag.toLocaleLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		tags.push(tag);
	}
	return { tags, bad };
};
