// The platforms a post can be for, their names, and which ones a post's copy targets.

import { Schema } from "effect";
import type { PostCopy, YoutubeCopy } from "./copy.ts";

export const CopyPlatform = Schema.Literals(["instagram", "tiktok", "youtube"]);

export type CopyPlatform = typeof CopyPlatform.Type;

/** One platform's copy, whichever it is: YouTube's fields are a superset of the others'. */
export type PlatformCopy = typeof YoutubeCopy.Type;

export const PLATFORM_NAMES: Readonly<Record<CopyPlatform, string>> = {
	instagram: "Instagram",
	tiktok: "TikTok",
	youtube: "YouTube",
};

/** Each platform that has copy, in a fixed order, with its copy. */
export const platformsOf = (copy: PostCopy): ReadonlyArray<readonly [CopyPlatform, PlatformCopy]> =>
	CopyPlatform.literals.flatMap((platform) => {
		const one = copy[platform];
		return one === undefined ? [] : [[platform, one] as const];
	});
