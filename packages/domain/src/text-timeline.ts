/**
 * What text a draft shows on each frame: which caption, which of its words are highlighted, and
 * the hook title. Every renderer reads its timing from here, in whole frames (`frameOf`), so ASS
 * and Takumi show each caption from the same frame.
 */

import type { CaptionGroup } from "./captions.ts";
import { frameOf, hookDuration } from "./direction.ts";

/**
 * Characters ASS reads as commands (braces start override tags, a backslash an escape) or can't
 * show. They're removed from ASS text, so a hook made only of them counts as no hook for every
 * renderer.
 */
export const ASS_UNSAFE = /[{}\\\r]/g;

/** The hook as it should show, or undefined when it's empty or would show nothing. */
export const shownHook = (hook: string | undefined): string | undefined => {
	const text = hook?.trim();
	return text && text.replace(ASS_UNSAFE, "").trim() !== "" ? text : undefined;
};

export interface TimedCaption {
	readonly text: string;
	/** Shown from this frame up to, but not including, `endFrame`. */
	readonly startFrame: number;
	readonly endFrame: number;
	/** Each word and the frame it's spoken from, never earlier than the word before it. */
	readonly words: ReadonlyArray<{ readonly text: string; readonly frame: number }>;
}

export interface TextTimeline {
	readonly captions: ReadonlyArray<TimedCaption>;
	readonly hook: { readonly text: string; readonly endFrame: number } | undefined;
	readonly highlight: boolean;
}

/**
 * Turns caption groups and the hook into frames, once. Word starts are kept in order, because a
 * transcript can list a word as starting before the one ahead of it, and the highlight only moves
 * forward.
 */
export const textTimeline = (
	groups: ReadonlyArray<CaptionGroup>,
	style: { readonly highlight: boolean },
	hook: string | undefined,
): TextTimeline => {
	const hookText = shownHook(hook);
	return {
		captions: groups.map((group) => {
			const startFrame = frameOf(group.start);
			const endFrame = frameOf(group.end);
			let previous = startFrame;
			const words = group.words.map((word) => {
				previous = Math.min(endFrame, Math.max(previous, frameOf(word.start)));
				return { text: word.text, frame: previous };
			});
			return { text: group.text, startFrame, endFrame, words };
		}),
		hook:
			hookText === undefined
				? undefined
				: { text: hookText, endFrame: frameOf(hookDuration(hookText)) },
		highlight: style.highlight,
	};
};

/** What shows on one frame. `age` counts frames since that text appeared: 0 on its first. */
export interface TextFrame {
	readonly caption:
		| {
				readonly index: number;
				readonly text: string;
				readonly words: ReadonlyArray<string>;
				/** How many of the words, from the first, take the highlight colour. */
				readonly spoken: number;
				readonly age: number;
		  }
		| undefined;
	readonly hook: { readonly text: string; readonly age: number } | undefined;
}

/** The text on frame `frame` (0 = the draft's first). Captions never overlap, so at most one shows. */
export const textAt = (timeline: TextTimeline, frame: number): TextFrame => {
	const index = timeline.captions.findIndex((c) => c.startFrame <= frame && frame < c.endFrame);
	const caption = timeline.captions[index];
	const hook = timeline.hook;
	return {
		caption:
			caption === undefined
				? undefined
				: {
						index,
						text: caption.text,
						words: caption.words.map((word) => word.text),
						spoken: timeline.highlight
							? caption.words.filter((word) => word.frame <= frame).length
							: 0,
						age: frame - caption.startFrame,
					},
		hook: hook !== undefined && frame < hook.endFrame ? { text: hook.text, age: frame } : undefined,
	};
};
