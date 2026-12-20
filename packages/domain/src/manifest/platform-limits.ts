// How long a post may run on each platform before it stops being a short, loses reach, or can't be
// posted (docs/research/platform-length.md).

import { Schema } from "effect";
import type { CopyPlatform } from "./platforms.ts";

// --- Platform length (docs/research/platform-length.md) -----------------------------------

/**
 * How long a post may run on each platform, and what happens past it: YouTube no longer counts a
 * vertical video as a Short, Instagram stops recommending a Reel to new audiences, and TikTok's
 * app records no longer. Only warnings: the platforms change these without notice. `checked` is
 * the day each was read on the platform's own help page.
 */
export const LengthMeaning = Schema.Literals(["short", "reach", "record"]);

export type LengthMeaning = typeof LengthMeaning.Type;

export interface PlatformLength {
	readonly maxSec: number;
	/** What going past it costs: not a Short, no reach to new audiences, or no recording. */
	readonly means: LengthMeaning;
	readonly source: string;
	/** The day it was read on the platform's help page, as YYYY-MM-DD. */
	readonly checked: string;
}

export const PLATFORM_LENGTH = {
	youtube: {
		maxSec: 180,
		means: "short",
		source: "https://support.google.com/youtube/answer/10059070",
		checked: "2026-12-06",
	},
	instagram: {
		maxSec: 180,
		means: "reach",
		source: "https://help.instagram.com/2720958398006062",
		checked: "2026-12-06",
	},
	tiktok: {
		maxSec: 600,
		means: "record",
		source: "https://www.tiktok.com/support/faq_detail?id=7581821547946580492",
		checked: "2026-12-06",
	},
} as const satisfies Readonly<Record<CopyPlatform, PlatformLength>>;
