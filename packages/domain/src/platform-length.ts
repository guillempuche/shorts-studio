// A post's length against each platform's limit (`PLATFORM_LENGTH` in publishing/numbers.ts). Only ever a
// warning: a longer post is still a good long video, and the limits change without notice. Each
// warning carries the step that fixes it, so an agent heals what's its to heal and tells the user
// the rest.

import { NextStep } from "@shorts-studio/kernel";
import { Schema } from "effect";
import type { PostCopy } from "./manifest/copy.ts";
import { LengthMeaning, PLATFORM_LENGTH } from "./manifest/platform-limits.ts";
import { CopyPlatform, PLATFORM_NAMES, platformsOf } from "./manifest/platforms.ts";

/** A platform the post runs past, and by how much. */
export const Overrun = Schema.Struct({
	platform: CopyPlatform,
	limitSec: Schema.Finite,
	/** Seconds past the limit, rounded up to a tenth, so it never reads as 0.0. */
	overSec: Schema.Finite,
	means: LengthMeaning,
	/** Guessed from the script's words, before there's audio to measure. */
	estimated: Schema.optionalKey(Schema.Boolean),
});
export type Overrun = typeof Overrun.Type;

/** An overrun as an operation reports it, with the step that fixes it. */
export const LengthWarning = Schema.Struct({
	...Overrun.fields,
	/** The step that fixes it: the agent's when it's free and its to take, else the user's. */
	fix: NextStep,
});
export type LengthWarning = typeof LengthWarning.Type;

/** The platforms a post is checked against: those it has copy for, or every one before it has any. */
export const targetPlatforms = (copy: PostCopy | undefined): ReadonlyArray<CopyPlatform> => {
	const withCopy = copy === undefined ? [] : platformsOf(copy).map(([platform]) => platform);
	return withCopy.length > 0 ? withCopy : CopyPlatform.literals;
};

// Rounding up to a tenth, after taking off what floating point adds: 180.3 − 180 is 0.30000000000001.
const tenthsUp = (seconds: number): number => Math.ceil(seconds * 10 - 1e-9) / 10;

/**
 * Each of `platforms` that `seconds` runs past. A length at the limit is within it, and a length
 * that isn't one (0, or NaN from an unreadable file) runs past nothing.
 */
export const overrunsOf = (
	seconds: number,
	platforms: ReadonlyArray<CopyPlatform>,
	{ estimated = false }: { readonly estimated?: boolean } = {},
): ReadonlyArray<Overrun> => {
	if (!Number.isFinite(seconds) || seconds <= 0) return [];
	return platforms.flatMap((platform) => {
		const { maxSec, means } = PLATFORM_LENGTH[platform];
		if (seconds <= maxSec) return [];
		return [
			{
				platform,
				limitSec: maxSec,
				overSec: tenthsUp(seconds - maxSec),
				means,
				...(estimated ? { estimated } : {}),
			},
		];
	});
};

const LIMIT_TEXT: Readonly<Record<LengthMeaning, (name: string, limit: number) => string>> = {
	short: (name, limit) => `${name} counts a vertical video as a Short up to ${limit} s`,
	reach: (name, limit) => `${name} doesn't recommend Reels over ${limit} s to new audiences`,
	record: (name, limit) => `${name} records at most ${limit} s in its app`,
};

/** One line a person reads: `YouTube counts a vertical video as a Short up to 180 s: 20 s over.` */
export const overrunText = (overrun: Overrun): string =>
	`${LIMIT_TEXT[overrun.means](PLATFORM_NAMES[overrun.platform], overrun.limitSec)}: ${overrun.estimated ? "about " : ""}${overrun.overSec} s over.`;
