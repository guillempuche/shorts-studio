// A post's length against the platforms it's for, as warnings in a result: each with the step that
// fixes it. A step the agent runs only once the user chose or did their part says so in its note;
// one with nothing to run, or an approval, is the user's. Never a failure, so no exit code changes.

import {
	LengthWarning,
	type Overrun,
	overrunsOf,
	overrunText,
	targetPlatforms,
} from "@shorts-studio/domain/platform-length";
import { type Post, stageOf } from "@shorts-studio/domain/post";
import { SPEECH } from "@shorts-studio/domain/story/numbers";
import type { NextStep } from "@shorts-studio/kernel";
import { agentStep, userStep } from "@shorts-studio/kernel";
import { Schema } from "effect";

/** The optional output field, spread into an operation's output struct. */
export const LengthWarningsField = {
	/** Platforms the post runs longer than (`PLATFORM_LENGTH`): a warning, never a failure. */
	lengthWarnings: Schema.optionalKey(Schema.Array(LengthWarning)),
};

/** The field as a value: `{}` or `{ lengthWarnings }`, spread into a result. */
const LengthWarnings = Schema.Struct(LengthWarningsField);
type LengthWarnings = typeof LengthWarnings.Type;

type Fix = (overrun: Overrun) => NextStep;

/**
 * `{ lengthWarnings }` when `seconds` runs past a platform `post` is for, else `{}`: spread into a
 * result. `estimated` marks a length guessed from the script.
 */
export const lengthWarningsOf = (
	post: Post,
	seconds: number,
	fix: Fix,
	options: { readonly estimated?: boolean } = {},
): LengthWarnings => {
	const warnings = overrunsOf(seconds, targetPlatforms(post.copy), options).map((overrun) => ({
		...overrun,
		fix: fix(overrun),
	}));
	return warnings.length === 0 ? {} : { lengthWarnings: warnings };
};

/** The fix for audio that's too long, by where it came from: only a recording can be trimmed. */
const audioFix = (post: Post): Fix => {
	if (post.audio?.source === "audio voice") return shortenApprovedScript(post.slug);
	if (post.audio?.source === "audio music") return remakeMusic(post.slug);
	return trimAudio;
};

/** The post's audio against the platforms, with the fix that fits where the audio came from. */
export const audioLengthWarnings = (post: Post): LengthWarnings =>
	post.audio === undefined ? {} : lengthWarningsOf(post, post.audio.durationSec, audioFix(post));

/**
 * The post's warnings as it stands: on its final video's length once it has one, which is what's
 * published, else on its audio's. None once it's published or archived: it can't change any more.
 */
export const postLengthWarnings = (post: Post): LengthWarnings => {
	const stage = stageOf(post);
	if (stage === "posted" || stage === "archived") return {};
	const final = post.final?.durationSec;
	if (final !== undefined) return lengthWarningsOf(post, final, trimFinal(post.slug));
	return audioLengthWarnings(post);
};

/** One line per warning, for a result's text. */
export const lengthWarningLines = (
	warnings: ReadonlyArray<LengthWarning> | undefined,
	prefix = "Warning: ",
): ReadonlyArray<string> => (warnings ?? []).map((warning) => `${prefix}${overrunText(warning)}`);

/** About how many words take `seconds` to say at the voices' own pace. */
const wordsIn = (seconds: number): number => Math.ceil((seconds * SPEECH.wordsPerMinute) / 60);

// --- Fixes, by who can take them ------------------------------------------------------------

/** The audio itself is too long: only the user can choose to cut it or post it elsewhere. */
export const trimAudio: Fix = ({ limitSec }) =>
	userStep(
		undefined,
		`Make the audio ${limitSec} s or shorter (trim the recording, or shorten the script), or keep copy only for the platforms it fits.`,
	);

/** The finished video is too long: the user trims it where it was edited, then it's recorded again. */
export const trimFinal =
	(slug: string): Fix =>
	({ limitSec }) =>
		agentStep(
			"post_finalize",
			{ post: slug, file: "<final.mp4>" },
			{ note: `Once the user has trimmed the video to ${limitSec} s or shorter in CapCut.` },
		);

/** A script not yet approved: the agent shortens it, free, before anything is spoken. */
export const shortenScript =
	(slug: string): Fix =>
	({ limitSec, overSec }) =>
		agentStep(
			"script_set",
			{ post: slug, file: "<script.md>" },
			{ note: `Cut about ${wordsIn(overSec)} words, so it reads in ${limitSec} s or less.` },
		);

/** An approved script: shortening it needs the user's approval again. */
export const shortenApprovedScript =
	(slug: string): Fix =>
	({ limitSec, overSec }) =>
		userStep(
			`script approve --post ${slug}`,
			`Shorten the script by about ${wordsIn(overSec)} words to read in ${limitSec} s or less (script set), then approve it again.`,
		);

/** Music already paid for: more music costs again, so the user chooses before the dry run. */
export const remakeMusic =
	(slug: string): Fix =>
	({ limitSec }) =>
		agentStep(
			"audio_music",
			{ post: slug, seconds: limitSec, dryRun: true },
			{ note: "Only if the user wants shorter music: it costs again, so ask them first." },
		);

/** Music asked for too long, before it's paid for: the agent asks for less, with a dry run. */
export const shorterMusic =
	(slug: string): Fix =>
	({ limitSec }) =>
		agentStep(
			"audio_music",
			{ post: slug, seconds: limitSec, dryRun: true },
			{ note: "Shorter music fits; show the user the estimate first." },
		);
