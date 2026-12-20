// The problems with a draft found without drawing anything: captions over their reading limits,
// beats with nothing to show, cuts close to a caption's edges, and emoji under ASS. `draft check`
// reports them, and `draft render` lists them in its result without failing.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { EditedCaption } from "@shorts-studio/domain/caption-edits";
import {
	assEmojiProblems,
	type CheckedBeat,
	cutProblems,
	emptyBeatProblems,
} from "@shorts-studio/domain/draft-checks";
import type { Beat, Post } from "@shorts-studio/domain/post";
import type { Problem } from "@shorts-studio/domain/problems";
import { captionLimitProblems } from "@shorts-studio/domain/story/caption-checks";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import type { Context } from "./context.ts";
import { postDir } from "./post-store.ts";
import type { TextRenderer } from "./render/ports.ts";

/** What a beat shows, as far as its files go: its clip when it has one, else its image. */
const pictureOf = (dir: string, beat: Beat): CheckedBeat["picture"] => {
	if (beat.clip !== undefined) return existsSync(join(dir, beat.clip.file)) ? "clip" : "clip-gone";
	return beat.image !== undefined && existsSync(join(dir, beat.image.file)) ? "image" : "none";
};

export const checkedBeats = (ctx: Context, post: Post): ReadonlyArray<CheckedBeat> => {
	const dir = postDir(ctx, post.slug);
	return (post.beats?.items ?? []).map((beat) => ({
		index: beat.index,
		start: beat.start,
		end: beat.end,
		picture: pictureOf(dir, beat),
	}));
};

/**
 * The problems found without drawing anything: captions over their limits, empty beats, cuts
 * close to a caption's edges, and, with ASS, emoji. `draft render` lists these too.
 */
export const cheapProblems = (
	captions: ReadonlyArray<EditedCaption>,
	hook: string | undefined,
	beats: ReadonlyArray<CheckedBeat>,
	textRenderer: TextRenderer,
): ReadonlyArray<Problem> => [
	...captionLimitProblems(captions),
	...emptyBeatProblems(beats),
	...cutProblems(captions, beats),
	...(textRenderer === "ass" ? assEmojiProblems(captions, shownHook(hook)) : []),
];
