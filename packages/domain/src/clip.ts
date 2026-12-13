// A beat's clip: video that shows in place of its image. Every clip source fills this one slot
// the same way (the user's footage with `clip import`, AI clips later), so drafts and the CapCut
// export need nothing per source.
//
// A clip is converted once into a working copy in the post's `clips/`: upright, 30 fps, SDR, big
// enough for a 1080×1920 crop, starting at the clip's start. Everything after that counts frames
// of the working copy.

import { Schema } from "effect";
import { FRAME, frameOf, framesOf } from "./manifest/numbers.ts";
import { Origin } from "./origin.ts";
import type { Beat } from "./post.ts";
import { CLIP, ClipSound, Focus } from "./render/numbers.ts";

/** What `clip animate` made a clip from, so a new image of the beat shows it's out of date. */
export const AiClip = Schema.Struct({
	provider: Schema.String,
	model: Schema.String,
	/** The motion prompt it was asked with. */
	prompt: Schema.String,
	/** The hash of the beat's image it was made from. */
	image: Schema.String,
	/** Its line in the post's history.jsonl. */
	attempt: Schema.String,
	/** The length the model was asked for, in seconds: what was paid for. */
	askedSec: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
	/** Its image, model, prompt and length: the same again is already made. */
	inputHash: Schema.String,
});
export type AiClip = typeof AiClip.Type;

export const BeatClip = Schema.Struct({
	/** The working copy, relative to the post folder. */
	file: Schema.String,
	/** The working copy's hash. */
	hash: Schema.String,
	/** The original file's hash: with the start, it names the working copy. */
	sourceHash: Schema.String,
	/** The original file's name, for messages. */
	source: Schema.String,
	/** Where in the original the clip starts, in seconds, on a whole frame. */
	from: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
	/** How many frames the working copy has. */
	frames: Schema.Int,
	/** Whether the working copy has sound at all. */
	hasSound: Schema.Boolean,
	focus: Focus,
	sound: ClipSound,
	/** Keep the last frame still for the rest of a beat longer than the clip. */
	hold: Schema.optionalKey(Schema.Boolean),
	origin: Origin,
	/** Made by `clip animate` from the beat's image. A clip imported with origin `ai` has none. */
	ai: Schema.optionalKey(AiClip),
});
export type BeatClip = typeof BeatClip.Type;

/** `seconds` on the frame it falls on, so a start always lands on a whole frame. */
export const onFrame = (seconds: number): number => frameOf(seconds) / FRAME.fps;

/** How a clip is scaled for its working copy, and how much of it a 1080×1920 crop keeps. */
export interface WorkingSize {
	/** Even, and at least the frame's size on both sides. */
	readonly width: number;
	readonly height: number;
	/** The share of the working copy's width and height the crop keeps: 1 for a portrait clip. */
	readonly keptWidth: number;
	readonly keptHeight: number;
	/** Above 1 when the clip is smaller than the frame and gets enlarged. */
	readonly scale: number;
}

/**
 * Up to the next even number: H.264 in 4:2:0 needs even sizes. The tiny shave keeps float error
 * just above an even size, as from `1080 / w * w`, from pushing it up by 2.
 */
const evenUp = (n: number): number => 2 * Math.ceil(n / 2 - 1e-9);

/** The smallest scale at which a 1080×1920 crop fits whole in a clip shown `width`×`height`. */
export const workingSize = (shown: {
	readonly width: number;
	readonly height: number;
}): WorkingSize => {
	const scale = Math.max(FRAME.width / shown.width, FRAME.height / shown.height);
	const width = Math.max(FRAME.width, evenUp(shown.width * scale));
	const height = Math.max(FRAME.height, evenUp(shown.height * scale));
	return {
		width,
		height,
		keptWidth: FRAME.width / width,
		keptHeight: FRAME.height / height,
		scale,
	};
};

/** How many frames a working copy can have of video lasting `durationSec`, from `from` on. */
export const framesAvailable = (durationSec: number, from: number): number =>
	Math.max(0, Math.min(frameOf(durationSec) - frameOf(from), CLIP.maxSec * FRAME.fps));

/** Whether a clip of `frames` frames shows for the whole of `beat`, or holds its last frame. */
export const coversBeat = (
	clip: { readonly frames: number; readonly hold?: boolean },
	beat: { readonly start: number; readonly end: number },
): boolean => clip.hold === true || clip.frames >= framesOf(beat);

/**
 * The latest start, on a whole frame, from which video lasting `durationSec` covers `beat`, or
 * undefined when even its first frame is too late.
 */
export const latestStartFor = (
	durationSec: number,
	beat: { readonly start: number; readonly end: number },
): number | undefined => {
	const frame = Math.min(frameOf(durationSec), CLIP.maxSec * FRAME.fps) - framesOf(beat);
	return frame < 0 ? undefined : frame / FRAME.fps;
};

/**
 * The sound a clip beat plays. Sound from someone else's video is never used, like their audio,
 * and `muteAll` (`capcut export --mute`) leaves every clip's sound out.
 */
export const soundOf = (clip: BeatClip, muteAll: boolean): ClipSound =>
	!muteAll && clip.sound === "under" && clip.hasSound && clip.origin !== "others"
		? "under"
		: "mute";

/** Beats whose clip is someone else's video: publishing it is the user's responsibility. */
export const clipsFromOthers = (beats: ReadonlyArray<Beat>): ReadonlyArray<number> =>
	beats.filter((b) => b.clip?.origin === "others").map((b) => b.index);

/** A clip a re-cut couldn't keep, and the beat it was on. */
export interface DroppedClip {
	readonly beat: number;
	readonly file: string;
}

/**
 * Moves each clip onto the new beat that starts on the same frame as its old beat. A clip with no
 * such beat is dropped and named; its working copy stays in `clips/`.
 */
export const carryClips = (
	before: ReadonlyArray<Beat>,
	after: ReadonlyArray<Beat>,
): { readonly items: ReadonlyArray<Beat>; readonly dropped: ReadonlyArray<DroppedClip> } => {
	const clipByStartFrame = new Map(
		before.flatMap((b) => (b.clip === undefined ? [] : [[frameOf(b.start), b.clip] as const])),
	);
	const items = after.map((b) => {
		const clip = clipByStartFrame.get(frameOf(b.start));
		return clip === undefined ? b : { ...b, clip };
	});

	const newStartFrames = new Set(after.map((b) => frameOf(b.start)));
	const dropped = before.flatMap((b) =>
		b.clip === undefined || newStartFrames.has(frameOf(b.start))
			? []
			: [{ beat: b.index, file: b.clip.file }],
	);
	return { items, dropped };
};

/**
 * The shortest of a model's `lengths` that covers `beat` and one frame more, in seconds, or
 * undefined when even the longest is too short.
 */
export const lengthFor = (
	lengths: ReadonlyArray<number>,
	beat: { readonly start: number; readonly end: number },
): number | undefined => {
	// One frame spare: a video converted at a steady 30 fps can come out a frame short of its length.
	const needed = framesOf(beat) + 1;
	return [...lengths].sort((a, b) => a - b).find((seconds) => seconds * FRAME.fps >= needed);
};

/**
 * How an AI clip of `frames` frames fills `beat`: whole, holding its last frame when it's at most
 * `CLIP.aiShortSec` short, or not at all.
 */
export const aiClipFit = (
	frames: number,
	beat: { readonly start: number; readonly end: number },
): "whole" | "hold" | "too-short" => {
	const missing = framesOf(beat) - frames;
	if (missing <= 0) return "whole";
	return missing <= CLIP.aiShortSec * FRAME.fps ? "hold" : "too-short";
};
