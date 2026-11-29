import { describe, expect, it } from "vitest";
import type { CaptionGroup } from "./captions.ts";
import { shownHook, textAt, textTimeline } from "./text-timeline.ts";

const caption = (start: number, end: number, words: ReadonlyArray<[string, number]>) =>
	({
		start,
		end,
		text: words.map(([text]) => text).join(" "),
		words: words.map(([text, wordStart]) => ({ text, start: wordStart, end: wordStart + 0.2 })),
	}) satisfies CaptionGroup;

const plain = { highlight: false };

describe("textAt", () => {
	it("should switch captions on the frame a start falls on exactly, never showing both", () => {
		// GIVEN one caption ending at 3.3 s and the next starting there (3.3·30 is 98.999… in floats)
		const timeline = textTimeline(
			[caption(2, 3.3, [["before", 2]]), caption(3.3, 4, [["after", 3.3]])],
			plain,
			undefined,
		);

		// WHEN frames 98 and 99 are read
		// THEN frame 98 shows the earlier caption and frame 99 the new one
		expect(textAt(timeline, 98).caption?.text).toBe("before");
		expect(textAt(timeline, 99).caption?.text).toBe("after");
	});

	it("should show a caption that starts between two frames from the nearest frame", () => {
		// GIVEN a caption starting at 3.316 s (frame 99.48)
		const timeline = textTimeline([caption(3.316, 4, [["now", 3.316]])], plain, undefined);

		// WHEN frames 98 and 99 are read
		// THEN it first shows on frame 99, its first frame (age 0)
		expect(textAt(timeline, 98).caption).toBeUndefined();
		expect(textAt(timeline, 99).caption).toMatchObject({ index: 0, text: "now", age: 0 });
		expect(textAt(timeline, 105).caption?.age).toBe(6);
	});

	it("should never show a caption whose start and end fall on the same frame", () => {
		// GIVEN a caption from 1.001 s to 1.009 s, both on frame 30
		const timeline = textTimeline([caption(1.001, 1.009, [["blink", 1.001]])], plain, undefined);

		// WHEN its frame is read
		// THEN nothing shows
		expect(textAt(timeline, 30).caption).toBeUndefined();
	});

	it("should highlight the words spoken so far when highlighting is on, and none when off", () => {
		// GIVEN three words from 1 s, the second at 1.5 s and the third at 2 s
		const group = caption(1, 3, [
			["one", 1],
			["two", 1.5],
			["three", 2],
		]);
		const highlighted = textTimeline([group], { highlight: true }, undefined);
		const off = textTimeline([group], plain, undefined);

		// WHEN frames before, on and after the second word's frame (45) are read
		// THEN the highlight grows on the frame each word starts
		expect(textAt(highlighted, 44).caption?.spoken).toBe(1);
		expect(textAt(highlighted, 45).caption?.spoken).toBe(2);
		expect(textAt(highlighted, 89).caption?.spoken).toBe(3);
		// AND with highlighting off no word is highlighted
		expect(textAt(off, 89).caption?.spoken).toBe(0);
	});

	it("should highlight words in order even when the transcript lists one starting too early", () => {
		// GIVEN a word whose start is before the word ahead of it
		const timeline = textTimeline(
			[
				caption(1, 3, [
					["one", 1],
					["two", 2],
					["three", 1.5],
				]),
			],
			{ highlight: true },
			undefined,
		);

		// WHEN the frame at 1.5 s is read
		// THEN only the first word is highlighted: "three" waits for "two"
		expect(textAt(timeline, 45).caption?.spoken).toBe(1);
		expect(textAt(timeline, 60).caption?.spoken).toBe(3);
	});

	it("should show the hook from the first frame for its reading time", () => {
		// GIVEN a three-word hook, shown for 2 s
		const timeline = textTimeline([], plain, "Forgive yourself, absurdly");

		// WHEN its first and last frames, and the one after, are read
		// THEN it shows from frame 0 to frame 59
		expect(textAt(timeline, 0).hook).toEqual({ text: "Forgive yourself, absurdly", age: 0 });
		expect(textAt(timeline, 59).hook?.age).toBe(59);
		expect(textAt(timeline, 60).hook).toBeUndefined();
	});

	it("should keep caption text exactly as written, markup characters included", () => {
		// GIVEN a word with an ampersand and angle brackets
		const timeline = textTimeline([caption(0, 1, [["R&D <now>", 0]])], plain, undefined);

		// WHEN its frame is read
		// THEN the text is unchanged
		expect(textAt(timeline, 0).caption?.text).toBe("R&D <now>");
	});
});

describe("shownHook", () => {
	it("should count a hook that would show nothing as no hook", () => {
		// GIVEN hooks that are missing, blank, or only characters ASS can't show
		// WHEN each is checked
		// THEN none is shown, and a real one is, trimmed
		for (const hook of [undefined, "", "   ", "{}", " {\\} "])
			expect(shownHook(hook)).toBeUndefined();
		expect(shownHook("  Look closer  ")).toBe("Look closer");
	});
});
