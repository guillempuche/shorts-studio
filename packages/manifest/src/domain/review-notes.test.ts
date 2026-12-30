import { describe, expect, it } from "vitest";
import {
	type DraftNote,
	draftBeatAt,
	draftBeatsOf,
	noteFrame,
	noteLine,
	parseTimedNotes,
	takeIn,
} from "./review-notes.ts";

const beats = [
	{ index: 0, start: 0, end: 1.5, text: "one" },
	{ index: 1, start: 1.5, end: 3.3, text: "two" },
	{ index: 2, start: 3.3, end: 5, text: "three" },
];

describe("draftBeatsOf", () => {
	it("should give each beat its frames, back to back over every frame of the draft", () => {
		// GIVEN three beats laid back to back over 5 s
		// WHEN the draft records them
		const ranges = draftBeatsOf(beats);
		// THEN they cover frames 0 to 149 with no gap or overlap
		expect(ranges.map((b) => [b.beat, b.firstFrame, b.lastFrame])).toEqual([
			[0, 0, 44],
			[1, 45, 98],
			[2, 99, 149],
		]);
	});
});

describe("noteFrame and draftBeatAt", () => {
	it("should put a note paused just before a beat change on the frame shown", () => {
		// GIVEN beat 2 starts at frame 99
		const ranges = draftBeatsOf(beats);
		// WHEN the video is paused at 3.32 s
		const frame = noteFrame(3.32, 5);
		// THEN the note is on frame 99, in beat 2
		expect(frame).toBe(99);
		expect(draftBeatAt(ranges, frame)?.beat).toBe(2);
	});

	it("should hold a note taken at the very end to the last frame", () => {
		// GIVEN a 5 s draft: frames 0 to 149
		// WHEN the player reports its whole duration, or more
		// THEN the note is on frame 149, never past it
		expect(noteFrame(5, 5)).toBe(149);
		expect(noteFrame(9, 5)).toBe(149);
		expect(noteFrame(-1, 5)).toBe(0);
	});

	it("should name the beat that was on screen, not today's, after the beats are cut again", () => {
		// GIVEN the draft rendered from these beats, then the beats were cut again
		const rendered = draftBeatsOf(beats);
		const recut = draftBeatsOf([{ index: 0, start: 0, end: 5, text: "all" }]);
		// WHEN a note is taken at 0:02 on that draft
		const frame = noteFrame(2, 5);
		// THEN it names beat 1 from the draft's own beats, which the re-cut would have called 0
		expect(draftBeatAt(rendered, frame)?.beat).toBe(1);
		expect(draftBeatAt(recut, frame)?.beat).toBe(0);
	});
});

describe("parseTimedNotes", () => {
	it("should read each time and note, as --note-at writes them", () => {
		// GIVEN two notes in the accepted time forms
		// WHEN read against a 66 s draft
		// THEN each has the frame shown then and its text
		expect(parseTimedNotes("0:12 too dark; 20.5 cut sooner", 66)).toEqual({
			notes: [
				{ frame: 360, text: "too dark" },
				{ frame: 615, text: "cut sooner" },
			],
		});
	});

	it("should refuse a part without a note, a time that isn't one, or one past the end", () => {
		// GIVEN parts the parser can't use
		// WHEN each is read
		// THEN each is refused with why
		expect(parseTimedNotes("0:12", 66)).toHaveProperty("refused");
		expect(parseTimedNotes("soon too dark", 66)).toHaveProperty("refused");
		expect(parseTimedNotes("2:00 too late", 66)).toHaveProperty("refused");
		expect(parseTimedNotes(" ; ", 66)).toHaveProperty("refused");
		expect(parseTimedNotes(`0:12 ${"a".repeat(2001)}`, 66)).toHaveProperty("refused");
	});
});

describe("takeIn", () => {
	const note = (id: string, draftHash: string): DraftNote => ({
		id,
		at: "2026-12-06T10:00:00.000Z",
		frame: 360,
		beat: 4,
		draftHash,
		text: `note ${id}`,
	});

	it("should take in the notes shown, mark the earlier draft's, and leave any that came later", () => {
		// GIVEN a note on the current draft, one on an earlier draft, and one that came in after the
		// user was shown the list
		const notes = [note("a", "new"), note("b", "old"), note("c", "new")];
		// WHEN the review of draft "new" takes in the notes it showed
		const { taken, left } = takeIn(notes, new Set(["a", "b"]), "new");
		// THEN the current one goes in as it is, the earlier one marked with its own hash
		expect(taken).toEqual([
			{ at: notes[0]?.at, frame: 360, beat: 4, draftHash: "new", text: "note a" },
			{ at: notes[0]?.at, frame: 360, beat: 4, draftHash: "old", text: "note b", earlier: true },
		]);
		// AND the one the user never saw keeps waiting
		expect(left.map((n) => n.id)).toEqual(["c"]);
	});
});

describe("noteLine", () => {
	it("should read as the player's clock, the beat, and the note", () => {
		// GIVEN a note on frame 369 of beat 4, about an earlier draft
		// WHEN printed
		// THEN it reads as a clock time, the beat and the text, marked
		expect(noteLine({ frame: 369, beat: 4, text: "too dark", earlier: true })).toBe(
			"0:12.3 beat 4 (an earlier draft): too dark",
		);
	});
});
