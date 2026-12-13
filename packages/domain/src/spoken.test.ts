import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { type Spoken, segmentsOf, spokenScript, spokenSeconds, voicesOf } from "./spoken.ts";
import { SPEECH } from "./story/numbers.ts";

/** The spoken form of `markdown`, failing the test when it can't be read. */
const read = (markdown: string): Spoken => {
	const result = spokenScript(markdown);
	if (Result.isFailure(result)) throw new Error(result.failure);
	return result.success;
};

describe("spokenScript", () => {
	it("should read the voice, language and music from the top, and leave out headings and notes", () => {
		// GIVEN a script with its header, a heading and a note for the user
		const markdown = [
			"voice: deep-narrator",
			"language: ca",
			"music: lofi piano",
			"",
			"# Hook",
			"<!-- keep this under 3 s -->",
			"You were told sleep is for the weak.",
		].join("\n");

		// WHEN it's read
		const spoken = read(markdown);

		// THEN the header sets the voice, language and music, and only the line is spoken
		expect(spoken).toMatchObject({ voice: "deep-narrator", language: "ca", music: "lofi piano" });
		expect(spoken.parts).toEqual([
			{
				kind: "say",
				voice: undefined,
				moment: undefined,
				text: "You were told sleep is for the weak.",
			},
		]);
	});

	it("should give a line its own voice and moment, and split it at a pause", () => {
		// GIVEN a line in another voice, at the vulnerable moment, with a pause and an emotion tag
		const spoken = read(
			"voice: deep-narrator\n[voice: bright-young][moment: vulnerable] [whispers] I believed it. [pause 0.6] For ten years.",
		);

		// THEN the emotion tag stays in the words, and the pause sits between them
		expect(spoken.parts).toEqual([
			{
				kind: "say",
				voice: "bright-young",
				moment: "vulnerable",
				text: "[whispers] I believed it.",
			},
			{ kind: "pause", seconds: 0.6 },
			{ kind: "say", voice: "bright-young", moment: "vulnerable", text: "For ten years." },
		]);
		// AND both voices are named, the script's own first
		expect(voicesOf(spoken)).toEqual(["deep-narrator", "bright-young"]);
	});

	it.each([
		["a moment that isn't one", "[moment: climax] Now.", "isn't a story moment"],
		["a pause that's too long", "Wait. [pause 9] Now.", `up to ${SPEECH.maxPauseSec} s`],
		["a pause that isn't a number", "Wait. [pause long] Now.", "like [pause 0.6]"],
		["a pause with no length", "Wait. [pause] Now.", "like [pause 0.6]"],
	])("should refuse %s, saying why", (_, line, why) => {
		// GIVEN a script with that line
		// WHEN it's read
		const result = spokenScript(`voice: deep-narrator\n${line}`);

		// THEN it's refused, naming what's wrong
		expect(Result.isFailure(result) && result.failure).toContain(why);
	});

	it("should read the header below a title heading", () => {
		// GIVEN a script that starts with its title
		// WHEN it's read
		// THEN its voice is still read
		expect(read("# Sleep\nvoice: narrator\nHello.").voice).toBe("narrator");
	});

	it("should have no voice-over without a voice line", () => {
		// GIVEN a plain script
		// WHEN it's read
		// THEN it has no voice
		expect(read("A story for the user to read.").voice).toBeUndefined();
	});
});

describe("segmentsOf", () => {
	it("should send neighbouring lines in one voice and moment as one request, at that moment's speed", () => {
		// GIVEN two hook lines, a pause, then a line in another voice
		const spoken = read(
			"voice: deep-narrator\n[moment: hook] One.\n[moment: hook] Two.\n[pause 0.5]\n[voice: bright-young] Three.",
		);

		// WHEN it's cut into requests
		const segments = segmentsOf({ ...spoken, voice: "deep-narrator" }, () => 1000);

		// THEN the hook lines go together, faster; the other voice speaks at its own pace
		expect(segments).toEqual([
			{ kind: "say", voice: "deep-narrator", text: "One. Two.", speed: SPEECH.speedByMoment.hook },
			{ kind: "pause", seconds: 0.5 },
			{ kind: "say", voice: "bright-young", text: "Three.", speed: 1 },
		]);
	});

	it("should cut a long run at sentence ends to fit the model's limit", () => {
		// GIVEN three sentences, and a model that takes 20 characters a request
		const spoken = read("voice: narrator\nThe first one. The second one. The third.");

		// WHEN it's cut into requests
		const segments = segmentsOf({ ...spoken, voice: "narrator" }, () => 20);

		// THEN each request holds whole sentences within the limit
		expect(segments.map((s) => (s.kind === "say" ? s.text : ""))).toEqual([
			"The first one.",
			"The second one.",
			"The third.",
		]);
	});
});

describe("spokenSeconds", () => {
	const read = (markdown: string): Spoken => {
		const spoken = spokenScript(markdown);
		if (Result.isFailure(spoken)) throw new Error(spoken.failure);
		return spoken.success;
	};

	it("should take the voices' pace for plain words", () => {
		// GIVEN as many words as the voices say in a minute
		const words = Array.from({ length: SPEECH.wordsPerMinute }, () => "word").join(" ");
		// WHEN the script's length is estimated
		// THEN it takes a minute
		expect(spokenSeconds(read(`voice: narrator\n\n${words}`))).toBeCloseTo(60);
	});

	it("should add pauses, leave out emotion tags and speed up a hook", () => {
		// GIVEN 16 hook words with an emotion tag, then a 2 s pause
		const hook = Array.from({ length: 16 }, () => "word").join(" ");
		const script = `voice: narrator\n\n[moment: hook] [whispers] ${hook} [pause 2]`;
		// WHEN its length is estimated
		const seconds = spokenSeconds(read(script));
		// THEN it's the words at the hook's speed, plus the pause
		const hookSpeed = SPEECH.speedByMoment.hook ?? 1;
		expect(seconds).toBeCloseTo((16 * 60) / (SPEECH.wordsPerMinute * hookSpeed) + 2);
	});
});
