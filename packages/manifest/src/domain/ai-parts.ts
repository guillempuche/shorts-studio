// The parts of a post AI made, worked out from what the post records, never stored. Platforms ask
// creators to label realistic AI content; whether these parts look real is the user's call.

import { Schema } from "effect";
import type { SlidePhoto } from "./carousel.ts";
import { isAiImage, Kind, type Post } from "./post.ts";

/** What AI made in a post's video. */
export const AiParts = Schema.Struct({
	/** Beats that show an image AI made: generated here, or imported from an AI elsewhere. */
	images: Schema.Array(Schema.Int),
	/** Beats that show a clip with origin `ai`. */
	clips: Schema.Array(Schema.Int),
	/** The kind of the post's audio, when AI made it. */
	audio: Schema.optionalKey(Kind),
	/** Whether AI made the music under the voice-over. */
	music: Schema.Boolean,
});
export type AiParts = typeof AiParts.Type;

/** What the user does on each platform while uploading a post with parts made by AI. */
export const AI_LABEL_REMINDER =
	"when uploading, the user turns on the platform's AI label if the parts made by AI look real";

/** A beat counts by what the video shows: its clip when it has one, else its image. */
export const aiPartsOf = (post: Post): AiParts => {
	const beats = post.beats?.items ?? [];
	return {
		images: beats
			.filter(
				(beat) => beat.clip === undefined && beat.image !== undefined && isAiImage(beat.image),
			)
			.map((beat) => beat.index),
		clips: beats.filter((beat) => beat.clip?.origin === "ai").map((beat) => beat.index),
		...(post.audio?.origin === "ai" ? { audio: post.audio.kind } : {}),
		music: post.music?.origin === "ai",
	};
};

export const hasAiParts = (parts: AiParts): boolean =>
	parts.images.length > 0 || parts.clips.length > 0 || parts.audio !== undefined || parts.music;

/** The slides AI made the picture of, and those nobody said, by number from 1. */
export interface SlidesByAi {
	readonly made: ReadonlyArray<number>;
	readonly unknown: ReadonlyArray<number>;
}

/** Whether AI made a slide's picture; slides set before that was recorded say it by their source. */
const isAiPhoto = (post: Post, photo: SlidePhoto): boolean | undefined => {
	if (photo.ai !== undefined) return photo.ai;
	if (photo.source === "clip") {
		return photo.origin === undefined ? undefined : photo.origin === "ai";
	}
	if (photo.source !== "beat") return undefined;
	const image = post.beats?.items.find((beat) => beat.index === photo.beat)?.image;
	// The beat may show another image since.
	return image?.hash === photo.sourceHash ? isAiImage(image) : undefined;
};

export const slidesByAi = (post: Post): SlidesByAi => {
	const shown = (post.carousel?.slides ?? []).flatMap(({ photo }, i) =>
		photo === undefined ? [] : [{ slide: i + 1, ai: isAiPhoto(post, photo) }],
	);
	return {
		made: shown.filter(({ ai }) => ai === true).map(({ slide }) => slide),
		unknown: shown.filter(({ ai }) => ai === undefined).map(({ slide }) => slide),
	};
};

/** Whether posting the slides needs the user's AI label decision. */
export const needsLabel = ({ made, unknown }: SlidesByAi): boolean =>
	made.length + unknown.length > 0;

/** `[0, 1, 2, 5]` → `"0–2, 5"`. */
const beatRanges = (beats: ReadonlyArray<number>): string => {
	const runs: Array<[number, number]> = [];
	for (const beat of [...beats].sort((a, b) => a - b)) {
		const last = runs.at(-1);
		if (last !== undefined && beat === last[1] + 1) last[1] = beat;
		else runs.push([beat, beat]);
	}
	return runs.map(([first, end]) => (first === end ? `${first}` : `${first}–${end}`)).join(", ");
};

const onBeats = (what: string, beats: ReadonlyArray<number>): string =>
	`${what} on ${beats.length === 1 ? "beat" : "beats"} ${beatRanges(beats)}`;

/** `"generated images on beats 0–5, an AI clip on beat 3, an AI voice-over"`; empty for none. */
export const describeAiParts = (parts: AiParts): string =>
	[
		...(parts.images.length === 0
			? []
			: [
					onBeats(
						parts.images.length === 1 ? "a generated image" : "generated images",
						parts.images,
					),
				]),
		...(parts.clips.length === 0
			? []
			: [onBeats(parts.clips.length === 1 ? "an AI clip" : "AI clips", parts.clips)]),
		...(parts.audio === undefined
			? []
			: [parts.audio === "speech" ? "an AI voice-over" : "an AI music track"]),
		...(parts.music ? ["AI music under the voice-over"] : []),
	].join(", ");
