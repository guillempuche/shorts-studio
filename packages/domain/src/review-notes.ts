// Notes the user takes while watching a draft or its slides, before deciding. A note on the draft
// is tied to the frame on screen and to the beat that frame showed in that very draft, so it still
// names the right beat after the beats are cut again. Notes wait in `post.json` until the user's
// review takes them in: `post review` for the draft, `carousel review` for one platform's slides.

import { Schema } from "effect";
import { CarouselPlatform } from "./manifest/carousel.ts";
import { frameAt, framesIn } from "./manifest/frames.ts";
import { FRAME, frameOf } from "./manifest/numbers.ts";

/** A beat as a draft showed it: its number, its first and last frame, and its words. */
export const DraftBeat = Schema.Struct({
	beat: Schema.Int,
	firstFrame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	lastFrame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	text: Schema.String,
});
export type DraftBeat = typeof DraftBeat.Type;

/** The most characters a note holds: enough for a paragraph, short enough to read in a terminal. */
const NOTE_MAX = 2000;

/** What a note may say: some words, at most `NOTE_MAX` characters. */
export const NoteText = Schema.String.check(
	Schema.isPattern(/\S/u, { message: "A note needs some words." }),
	Schema.isMaxLength(NOTE_MAX, { message: `A note holds at most ${NOTE_MAX} characters.` }),
);

/** A note on the draft, waiting for `post review`. */
export const DraftNote = Schema.Struct({
	/** Names the note, so a review takes in exactly the notes it printed. */
	id: Schema.String,
	at: Schema.String,
	frame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	/** The beat on that frame in the draft the note was taken on; unknown for an older draft. */
	beat: Schema.optionalKey(Schema.Int),
	draftHash: Schema.String,
	text: NoteText,
});
export type DraftNote = typeof DraftNote.Type;

/** A note on one platform's slide, waiting for `carousel review`. Slides are numbered from 1. */
export const SlideWaitingNote = Schema.Struct({
	id: Schema.String,
	at: Schema.String,
	platform: CarouselPlatform,
	slide: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
	/** The render the slide was looked at in (`CarouselRender.id`). */
	render: Schema.String,
	/** The slide's title then, so the note reads right after the slides are reordered. */
	title: Schema.String,
	text: NoteText,
});
export type SlideWaitingNote = typeof SlideWaitingNote.Type;

/** Notes taken before a decision. They never change a post's stage or a carousel's status. */
export const WaitingNotes = Schema.Struct({
	draft: Schema.optionalKey(Schema.Array(DraftNote)),
	slides: Schema.optionalKey(Schema.Array(SlideWaitingNote)),
});
export type WaitingNotes = typeof WaitingNotes.Type;

/**
 * `waiting` with its `part` replaced by `notes`. An empty part, and then empty waiting notes,
 * are left out, so `post.json` holds no empty lists once every note was taken in.
 */
export const replaceWaiting = <K extends keyof WaitingNotes>(
	waiting: WaitingNotes | undefined,
	part: K,
	notes: NonNullable<WaitingNotes[K]>,
): WaitingNotes | undefined => {
	const { [part]: _, ...rest } = waiting ?? {};
	const next: WaitingNotes = notes.length === 0 ? rest : { ...rest, [part]: notes };
	return Object.keys(next).length === 0 ? undefined : next;
};

/** A draft note as a review keeps it. `earlier` marks one taken on a draft before the reviewed one. */
export const ReviewedNote = Schema.Struct({
	at: Schema.String,
	frame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	beat: Schema.optionalKey(Schema.Int),
	draftHash: Schema.String,
	text: NoteText,
	earlier: Schema.optionalKey(Schema.Literal(true)),
});
export type ReviewedNote = typeof ReviewedNote.Type;

/** Each beat's frames as a draft renders them: back to back, each ending where the next starts. */
export const draftBeatsOf = (
	beats: ReadonlyArray<{
		readonly index: number;
		readonly start: number;
		readonly end: number;
		readonly text: string;
	}>,
): ReadonlyArray<DraftBeat> =>
	beats.map((beat) => ({
		beat: beat.index,
		firstFrame: frameOf(beat.start),
		lastFrame: Math.max(frameOf(beat.start), frameOf(beat.end) - 1),
		text: beat.text,
	}));

/**
 * The draft beat that shows `frame`. Beats sit back to back, so only a frame past the last beat
 * (a draft a frame or two longer than its beats) falls outside them: it gets the last one, as
 * `beatAtFrame` gives it.
 */
export const draftBeatAt = (
	beats: ReadonlyArray<DraftBeat>,
	frame: number,
): DraftBeat | undefined =>
	beats.find((beat) => beat.firstFrame <= frame && frame <= beat.lastFrame) ?? beats.at(-1);

/**
 * The frame on screen at `seconds` of a draft of `durationSec`: floor(t·30), as `frameAt` counts,
 * held to the last frame, since a player paused at its end reports the whole duration.
 */
export const noteFrame = (seconds: number, durationSec: number): number =>
	// The 1e-6 keeps a time on a frame's start, such as 4.1 s (122.99… frames), on that frame.
	Math.min(Math.max(0, Math.floor(seconds * FRAME.fps + 1e-6)), framesIn(durationSec) - 1);

/** One `<time> <text>` part of `--note-at`, such as `0:12 too dark`. */
const TIMED_NOTE = /^(\S+)\s+(\S.*)$/su;

/**
 * `"0:12 too dark;0:20.5 cut sooner"` → each note's frame and text in a draft of `durationSec`, or
 * why one can't be read. Split on `;`, like `--beat-notes`.
 */
export const parseTimedNotes = (
	value: string,
	durationSec: number,
):
	| { readonly notes: ReadonlyArray<{ readonly frame: number; readonly text: string }> }
	| { readonly refused: string } => {
	const notes: Array<{ readonly frame: number; readonly text: string }> = [];
	for (const part of value
		.split(";")
		.map((p) => p.trim())
		.filter(Boolean)) {
		const match = TIMED_NOTE.exec(part);
		if (match === null) return { refused: `"${part}" isn't a time followed by a note.` };
		const at = frameAt(String(match[1]), durationSec);
		if ("refused" in at) return at;
		const text = String(match[2]).trim();
		if (text.length > NOTE_MAX) {
			return {
				refused: `The note at ${match[1]} has ${text.length} characters; a note holds ${NOTE_MAX}.`,
			};
		}
		notes.push({ frame: at.frame, text });
	}
	return notes.length > 0 ? { notes } : { refused: `"${value}" holds no note.` };
};

/**
 * Splits the waiting draft notes for a review of the draft `draftHash`: the ones the user was
 * shown (`shownIds`) are taken in, current or earlier; any that came in since stay waiting.
 */
export const takeIn = (
	notes: ReadonlyArray<DraftNote>,
	shownIds: ReadonlySet<string>,
	draftHash: string,
): { readonly taken: ReadonlyArray<ReviewedNote>; readonly left: ReadonlyArray<DraftNote> } => ({
	taken: notes
		.filter((note) => shownIds.has(note.id))
		.map(({ id: _id, ...note }) =>
			note.draftHash === draftHash ? note : { ...note, earlier: true as const },
		),
	left: notes.filter((note) => !shownIds.has(note.id)),
});

/** `m:ss.s` for a frame, as the user reads a player's clock. */
export const clockOf = (frame: number): string => {
	const seconds = frame / FRAME.fps;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, "0")}`;
};

/** One line per note, for the terminal: `0:12.0 beat 4: too dark`, marked when about an earlier draft. */
export const noteLine = (note: {
	readonly frame: number;
	readonly beat?: number;
	readonly text: string;
	readonly earlier?: true;
}): string =>
	`${clockOf(note.frame)}${note.beat === undefined ? "" : ` beat ${note.beat}`}${note.earlier ? " (an earlier draft)" : ""}: ${note.text}`;
