import type { Word } from "@shorts-studio/manifest";
import { describe, expect, it } from "vitest";
import { DEFAULT_CAPTION_STYLE, fromSrt, groupCaptions, toAss, toSrt } from "./captions.ts";
import { CAPTION_LAYOUT } from "./render/numbers.ts";
import { CAPTION_LIMITS } from "./story/numbers.ts";

/** A steady speaker: words of 0.3 s with 0.05 s between them. */
const steadyWords = (count: number): Array<Word> =>
	Array.from({ length: count }, (_, i) => ({
		text: `word${i}`,
		start: i * 0.35,
		end: i * 0.35 + 0.3,
	}));

describe("groupCaptions", () => {
	it("should show at most four words at a time", () => {
		// GIVEN twenty steady words
		// WHEN they are grouped into captions
		const groups = groupCaptions(steadyWords(20));

		// THEN no caption holds more than four words
		for (const group of groups) expect(group.text.split(" ").length).toBeLessThanOrEqual(4);
	});

	it("should start a new caption rather than pass two lines of text", () => {
		// GIVEN three quick 15-letter words, 47 characters together
		const long = "abcdefghijklmno";
		const words: Array<Word> = [0, 1, 2].map((i) => ({
			text: long,
			start: i * 0.2,
			end: i * 0.2 + 0.15,
		}));

		// WHEN they are grouped into captions
		const groups = groupCaptions(words);

		// THEN no caption is longer than the character limit
		expect(groups.length).toBeGreaterThan(1);
		for (const group of groups)
			expect(group.text.length).toBeLessThanOrEqual(CAPTION_LIMITS.maxChars);
	});

	it("should show each caption while its words are spoken, without bridging a pause", () => {
		// GIVEN four words, a pause, then one more word at 5 s
		const words = [...steadyWords(4), { text: "later", start: 5, end: 5.5 }];

		// WHEN they are grouped into captions
		const groups = groupCaptions(words);

		// THEN the first caption starts with its first word and ends before the pause is over
		expect(groups[0]?.start).toBe(words[0]?.start);
		expect(groups[0]?.end).toBeLessThan(5);
		// AND the last caption starts with the word after the pause
		expect(groups.at(-1)?.start).toBe(5);
	});

	it("should never leave one word alone mid-sentence", () => {
		// GIVEN seven words where the fifth would start a caption of its own
		const words: Array<Word> = [
			{ text: "we", start: 0, end: 0.2 },
			{ text: "keep", start: 0.25, end: 0.45 },
			{ text: "going", start: 0.5, end: 0.7 },
			{ text: "back", start: 0.75, end: 0.95 },
			{ text: "again,", start: 1.0, end: 1.3 },
			{ text: "and", start: 2.0, end: 2.2 },
			{ text: "again.", start: 2.25, end: 2.6 },
		];

		// WHEN they are grouped into captions
		const groups = groupCaptions(words);

		// THEN no caption but the last holds a single word
		for (const group of groups.slice(0, -1)) expect(group.words.length).toBeGreaterThan(1);
	});

	it("should not let a lone word make a caption of more than four words", () => {
		// GIVEN four quick words, a fifth that ends a clause, then two more
		const words: Array<Word> = [
			...["a", "b", "c", "d"].map((text, i) => ({ text, start: i * 0.2, end: i * 0.2 + 0.15 })),
			{ text: "e,", start: 0.8, end: 0.95 },
			{ text: "f", start: 1.0, end: 1.15 },
			{ text: "g", start: 1.2, end: 1.35 },
		];

		// WHEN they are grouped into captions
		const groups = groupCaptions(words);

		// THEN the clause's last word shares a caption with the word before it, within four words
		expect(groups.map((g) => g.text)).toEqual(["a b c", "d e,", "f g"]);
	});

	it("should not join a lone word to a caption across a pause", () => {
		// GIVEN a sentence ending at 0.9 s, 5 seconds of silence, then three words from 6 s
		const words: Array<Word> = [
			{ text: "Hello", start: 0, end: 0.4 },
			{ text: "there.", start: 0.45, end: 0.9 },
			{ text: "So,", start: 6, end: 6.3 },
			{ text: "what", start: 6.5, end: 6.7 },
			{ text: "now", start: 6.75, end: 7 },
		];

		// WHEN they are grouped into captions
		const groups = groupCaptions(words);

		// THEN the word after the silence joins the words after it
		expect(groups.map((g) => g.text)).toEqual(["Hello there.", "So, what now"]);
		// AND no caption stays on screen through the silence
		expect(groups[0]?.end).toBeLessThan(6);
		expect(groups[1]?.start).toBe(6);
	});

	it("should keep a caption up long enough to read it", () => {
		// GIVEN a long caption spoken fast, then a pause
		const words: Array<Word> = [
			{ text: "absolutely", start: 0, end: 0.3 },
			{ text: "uncomfortable", start: 0.32, end: 0.6 },
			{ text: "truths.", start: 0.62, end: 0.9 },
			{ text: "Later", start: 4, end: 4.3 },
			{ text: "on.", start: 4.35, end: 4.6 },
		];

		// WHEN they are grouped into captions
		const [first] = groupCaptions(words);

		// THEN the first stays up for its characters at the reading speed cap
		expect((first?.end ?? 0) - (first?.start ?? 0)).toBeGreaterThanOrEqual(
			(first?.text.length ?? 0) / CAPTION_LIMITS.maxCharsPerSec - 1e-9,
		);
	});
});

describe("toAss and toSrt", () => {
	const caption = {
		start: 1.25,
		end: 2.5,
		text: "hello {there}",
		words: [
			{ text: "hello", start: 1.25, end: 1.8 },
			{ text: "{there}", start: 1.9, end: 2.4 },
		],
	};

	it("should write ASS and SRT times that match the caption groups", () => {
		// GIVEN one caption from 1.25 s to 2.5 s with braces in its text
		// WHEN both files are written
		const ass = toAss([caption]);
		const srt = toSrt([caption]);

		// THEN ASS carries the times snapped to frames 38 and 75, without the braces that start
		// override tags there
		expect(ass).toContain("Dialogue: 0,0:00:01.26,0:00:02.49,Caption,,0,0,0,,hello there");
		// AND SRT carries the same times with the text unchanged
		expect(srt).toContain("1\n00:00:01,250 --> 00:00:02,500\nhello {there}");
	});

	it("should read back the captions toSrt wrote, past an hour and over two lines", () => {
		// GIVEN two captions, one past the first hour and one on two lines
		const groups = [
			{ start: 0.04, end: 1.5, text: 'Say "hi" é', words: [] },
			{ start: 3725.25, end: 3726, text: "first line\nsecond line", words: [] },
		];

		// WHEN they're written as SRT with Windows line ends and read back
		const cues = fromSrt(toSrt(groups).replace(/\n/g, "\r\n"));

		// THEN each comes back with its times and text
		expect(cues).toEqual([
			{ start: 0.04, end: 1.5, text: 'Say "hi" é' },
			{ start: 3725.25, end: 3726, text: "first line\nsecond line" },
		]);
	});

	it("should read no captions from an empty file or blocks without times", () => {
		// GIVEN an empty file, and a block whose times line is broken
		// WHEN they're read
		// THEN there are no captions
		expect(fromSrt("")).toEqual([]);
		expect(fromSrt("1\nnot a time\nHello\n")).toEqual([]);
	});

	it("should place captions at the layout's bottom margin and show the hook title from the start", () => {
		// GIVEN one caption and a hook title
		const groups = groupCaptions([{ text: "Hello there.", start: 0, end: 1 }]);

		// WHEN the ASS file is written
		const ass = toAss(groups, undefined, "Forgive yourself, absurdly");

		// THEN the caption style sits at the layout's bottom margin
		const style = ass.split("\n").find((line) => line.startsWith("Style: Caption,"));
		expect(style?.endsWith(`,${CAPTION_LAYOUT.marginBottom},1`)).toBe(true);
		// AND the hook title shows from 0 s for two to three seconds (ending just before its frame)
		expect(ass).toMatch(
			/Dialogue: 1,0:00:00\.00,0:00:0(1\.99|2\.\d\d),Hook,,0,0,0,,Forgive yourself, absurdly/,
		);
	});

	it("should leave the hook title out when there is none", () => {
		// GIVEN one caption and a blank hook
		const groups = groupCaptions([{ text: "Hello there.", start: 0, end: 1 }]);

		// WHEN the ASS file is written
		const ass = toAss(groups, undefined, "  ");

		// THEN only the caption is shown
		expect(ass).not.toContain(",Hook,");
		expect(ass).toContain(",Caption,");
	});

	it("should time captions one centisecond before their frame, so ffmpeg shows them on it", () => {
		// GIVEN captions starting at 3.316 s (frame 99), 3.7 s (frame 111) and 6.9 s (frame 207),
		// and one at 0.066 s (frame 2)
		const at = (start: number, text: string) => ({
			start,
			end: start + 0.2,
			text,
			words: [{ text, start, end: start + 0.2 }],
		});

		// WHEN the ASS file is written
		const ass = toAss([at(0.066, "a"), at(3.316, "b"), at(3.7, "c"), at(6.9, "d")]);

		// THEN each starts just before its frame: never on it, which ffmpeg's millisecond
		// rounding can show a frame late, and never as early as the frame before
		expect(ass).toContain("Dialogue: 0,0:00:00.06,");
		expect(ass).toContain("Dialogue: 0,0:00:03.29,");
		expect(ass).toContain("Dialogue: 0,0:00:03.69,");
		expect(ass).toContain("Dialogue: 0,0:00:06.89,");
	});

	it("should keep backslashes out of ASS text, where they'd be read as commands", () => {
		// GIVEN a caption with a backslash escape in it
		const ass = toAss([{ ...caption, text: "a\\Nb", words: [] }]);

		// THEN the backslash is gone and the line isn't broken
		expect(ass).toContain(",Caption,,0,0,0,,aNb");
	});

	it("should colour each word as it's spoken when highlighting is on", () => {
		// GIVEN two words
		const groups = groupCaptions([
			{ text: "Hello", start: 0, end: 0.4 },
			{ text: "there.", start: 0.5, end: 0.9 },
		]);

		// WHEN captions are written with highlighting
		const ass = toAss(groups, { ...DEFAULT_CAPTION_STYLE, highlight: true });

		// THEN each word carries a karaoke timing until the next word starts (0.49 s: the caption
		// starts at 0, and the next word one centisecond before its frame)
		expect(ass).toMatch(/\{\\k49\}Hello \{\\k\d+\}there\./);
	});

	it("should keep braces and backslashes out of each karaoke word", () => {
		// GIVEN a highlighted caption whose words carry braces and a backslash escape
		const ass = toAss(
			[
				{
					start: 1.25,
					end: 2.5,
					text: "{hello} a\\Nb there",
					words: [
						{ text: "{hello}", start: 1.25, end: 1.8 },
						{ text: "a\\Nb", start: 1.85, end: 2.1 },
						{ text: "there", start: 2.2, end: 2.4 },
					],
				},
			],
			{ ...DEFAULT_CAPTION_STYLE, highlight: true },
		);

		// WHEN its text is read
		const text = ass
			.split("\n")
			.find((line) => line.startsWith("Dialogue: 0,"))
			?.split(",,0,0,0,,")[1];

		// THEN each word keeps only its karaoke tag and plain text
		expect(text).toBe("{\\k60}hello {\\k33}aNb {\\k30}there");
	});

	it("should switch words on their frames in a caption that starts the audio", () => {
		// GIVEN a caption from 0 s whose words start on frames 0, 4 and 8
		const ass = toAss(
			[
				{
					start: 0,
					end: 1,
					text: "one two three",
					words: [
						{ text: "one", start: 0, end: 0.1 },
						{ text: "two", start: 0.133, end: 0.2 },
						{ text: "three", start: 0.267, end: 0.5 },
					],
				},
			],
			{ ...DEFAULT_CAPTION_STYLE, highlight: true },
		);

		// WHEN its karaoke timings are read
		const timings = [...ass.matchAll(/\\k(\d+)/g)].map((m) => Number(m[1]));

		// THEN, counted from its start at 0, each switch falls one centisecond before its frame:
		// 0.13 s for frame 4 (0.133 s) and 0.26 s for frame 8 (0.267 s)
		expect(timings.slice(0, 2)).toEqual([13, 13]);
	});

	it("should keep karaoke timings in step with the frames words are spoken on", () => {
		// GIVEN a caption from 1 s whose words start at 1.1 s, 1.5 s and (listed too early) 1.4 s
		const ass = toAss(
			[
				{
					start: 1,
					end: 2,
					text: "one two three",
					words: [
						{ text: "one", start: 1.1, end: 1.4 },
						{ text: "two", start: 1.5, end: 1.6 },
						{ text: "three", start: 1.4, end: 1.9 },
					],
				},
			],
			{ ...DEFAULT_CAPTION_STYLE, highlight: true },
		);

		// WHEN the karaoke timings are read
		const timings = [...ass.matchAll(/\\k(\d+)/g)].map((m) => Number(m[1]));

		// THEN none is negative, "three" waits for "two", and together they last the caption
		expect(timings).toEqual([10, 40, 0, 50]);
		expect(timings.reduce((a, b) => a + b, 0)).toBe(100);
	});
});

describe("toAss with the look", () => {
	it("should write the look's colours, the font libass matches, and a hook scaled with the text", () => {
		// GIVEN a look with orange text, a translucent accent and 100 px captions
		const style = {
			...DEFAULT_CAPTION_STYLE,
			fontSize: 100,
			highlight: true,
			colours: { text: "#ff8800ff", accent: "#00ff0080" },
		};

		// WHEN the captions are written for a font libass knows as "Lora SemiBold"
		const ass = toAss(groupCaptions(steadyWords(4)), style, "Hi there all", "Lora SemiBold");

		// THEN the spoken colour is the accent with ASS's inverted alpha, the rest the text colour,
		// both styles name the legacy family, and the hook is 1.2 times the caption size
		expect(ass).toContain("Style: Caption,Lora SemiBold,100,&H7F00FF00,&H000088FF,");
		expect(ass).toContain("Style: Hook,Lora SemiBold,120,&H000088FF,&H000088FF,");
	});
});
