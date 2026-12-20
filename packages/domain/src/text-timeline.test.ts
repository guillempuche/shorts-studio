import { describe, expect, it } from "vitest";
import { TEXT_MOTION } from "./render/numbers.ts";
import type { CaptionGroup } from "./story/caption-groups.ts";
import { shownHook, textAt, textRuns, textTimeline } from "./text-timeline.ts";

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

describe("textRuns", () => {
	it("should draw a highlighted caption once per pop-in frame and once per word after it", () => {
		// GIVEN a 3-word caption on frames 0–89, words on frames 0, 30 and 60, highlight on
		const timeline = textTimeline(
			[
				caption(0, 3, [
					["one", 0],
					["two", 1],
					["three", 2],
				]),
			],
			{ highlight: true },
			undefined,
		);

		// WHEN its 90 frames are split into runs
		const runs = textRuns(timeline, 90);

		// THEN each pop-in frame is its own state, then one state per word
		expect(runs).toHaveLength(TEXT_MOTION.popIn.frames + 3);
		expect(runs.map((run) => run.state.caption?.spoken)).toEqual([1, 1, 1, 1, 1, 2, 3]);
		// AND the runs cover exactly the 90 frames
		expect(runs.reduce((sum, run) => sum + run.frames, 0)).toBe(90);
	});

	it("should show the hook alone again in a gap between two captions", () => {
		// GIVEN a hook shown for 2 s and captions on frames 0–14 and 45–74
		const timeline = textTimeline(
			[caption(0, 0.5, [["first", 0]]), caption(1.5, 2.5, [["second", 1.5]])],
			plain,
			"A hook to read first",
		);

		// WHEN 75 frames are split into runs
		const runs = textRuns(timeline, 75);

		// THEN the gap from frame 15 shows the settled hook and no caption
		const gap = runs.find((run) => run.state.caption === undefined);
		expect(gap?.state.hook).toEqual({
			text: "A hook to read first",
			age: TEXT_MOTION.hookSlideIn.frames,
		});
		expect(gap?.frames).toBe(30);
	});

	it("should cut text that runs past the last frame", () => {
		// GIVEN a caption from frame 0 to frame 60
		const timeline = textTimeline([caption(0, 2, [["long", 0]])], plain, undefined);

		// WHEN only 10 frames are asked for
		const runs = textRuns(timeline, 10);

		// THEN the runs stop at frame 10
		expect(runs.reduce((sum, run) => sum + run.frames, 0)).toBe(10);
	});

	it("should give one empty run when there is no text", () => {
		// GIVEN no captions and no hook
		// WHEN 30 frames are split
		// THEN one run shows nothing for all of them
		expect(textRuns(textTimeline([], plain, undefined), 30)).toEqual([
			{ state: { caption: undefined, hook: undefined }, frames: 30 },
		]);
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
