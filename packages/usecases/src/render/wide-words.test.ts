import { describe, expect, it } from "vitest";
import type { BoxFit } from "./ports.ts";
import { adviseOnce, boxFitProblems, cutWordProblems, libassWordProblems } from "./wide-words.ts";

/** A title's fit with `text` its only wide word. */
const fitWith = (text: string, cut: boolean, overflow = 0): BoxFit => ({
	role: "title",
	lines: overflow > 0 ? 4 : 2,
	overflow,
	scale: 0.75,
	wideWords: [{ text, over: 100, cut }],
	wrappedWords: [],
});

/** What's said about `word`, cut by Takumi and then drawn by libass. */
const saidOf = (word: string): ReadonlyArray<string> =>
	[cutWordProblems, libassWordProblems].flatMap((problemsOf) =>
		adviseOnce(problemsOf(fitWith(word, true), "slide 1, title")).map(({ what }) => what),
	);

describe("advice about a word wider than its box", () => {
	for (const { word, says } of [
		{ word: "https://mymorningwalksguide", says: /any https:\/\/ and www\..*copy set/u },
		{ word: "mymorningwalksguide.com", says: /shorter link.*copy set/u },
		{ word: "mymorningwalksguide.com,", says: /shorter link/ },
		{ word: "mymorningwalksguide.com?day=1", says: /shorter link/ },
		{ word: "(www.mymorningwalksguide)", says: /shorter link/ },
		{ word: '"https://mymorningwalksguide.com"', says: /shorter link/ },
		{ word: "(#MorningWalksBeforeNine)", says: /shorter one|shorter hashtag/ },
		{ word: "@morningwalksguide!", says: /: put it in the post's text instead \(copy set\)$/u },
		{ word: "hello@mymorningwalksguide.com", says: /: put it in the post's text instead/u },
		{ word: "$1,250,000,000.50", says: /: write it shorter, as in \$1\.25 billion$/u },
		{ word: "1.250.000.000,50", says: /: write it shorter/u },
	]) {
		it(`should suit ${word}, with no hyphen or space in it`, () => {
			// GIVEN a word that a hyphen or a space would ruin
			// WHEN Takumi had to cut it, and when libass draws it
			const said = saidOf(word);

			// THEN both say what to do instead
			expect(said).toHaveLength(2);
			for (const what of said) {
				expect(what).toMatch(says);
				expect(what).not.toMatch(/hyphen|a space/);
			}
		});
	}

	it("should ask for a place to break in a plain word", () => {
		// GIVEN a long word at the end of a sentence
		// WHEN Takumi had to cut it, and when libass draws it
		const [cut, tooWide] = saidOf("Geschwindigkeitsbegrenzung.");

		// THEN each names a break its renderer uses
		expect(cut).toMatch(/hyphen or a space/);
		expect(tooWide).toMatch(/a space/);
		expect(tooWide).not.toContain("hyphen");
	});

	it("should ask nothing of the user that a chat can't do", () => {
		// GIVEN a link drawn by libass
		// WHEN it's reported
		const [, tooWide] = saidOf("mymorningwalksguide.com");

		// THEN it says what happens, and names no renderer or settings file
		expect(tooWide).toContain("can run off the screen");
		expect(tooWide).not.toMatch(/libass|Takumi|config\.json/);
	});

	it("should be said once for each kind of word", () => {
		// GIVEN two links and two plain words, all cut
		const found = ["example.com/a", "example.com/b", "mmmm", "wwww"].flatMap((word) =>
			cutWordProblems(fitWith(word, true), word),
		);

		// WHEN they're listed
		const said = adviseOnce(found).map(({ what }) => what);

		// THEN every word is named, and only the first of each kind says what to do
		expect(said).toHaveLength(4);
		expect(said.map((what) => /shorter/.test(what))).toEqual([true, false, true, false]);
	});
});

describe("a box with too many lines", () => {
	it("should name a word too wide for it among the problems, without saying it was cut", () => {
		// GIVEN a word that would be cut, in a box that still takes too many lines
		// WHEN its problems are listed
		const { problems, cutWords, outgrown } = boxFitProblems(
			fitWith("w".repeat(50), true, 65),
			"slide 2, title",
			"its box",
		);

		// THEN a refusal, which draws nothing, names the lines and the word
		const said = adviseOnce(problems).map(({ what }) => what);
		expect(said).toEqual([
			expect.stringMatching(/^takes 4 lines, more than its box holds$/),
			expect.stringMatching(/^"w{29}…" is wider than its box, even at the smallest size: /u),
		]);
		expect(said.join(" ")).not.toContain("cut");
		expect(cutWords).toEqual([]);
		expect(outgrown).toBe(true);
	});

	it("should leave a cut word a warning when the lines fit", () => {
		// GIVEN a word that was cut, in a box whose lines fit
		// WHEN its problems are listed
		const { problems, cutWords, outgrown } = boxFitProblems(
			fitWith("w".repeat(50), true),
			"slide 2, title",
			"its box",
		);

		// THEN nothing stops the picture
		expect(problems).toEqual([]);
		expect(cutWords).toHaveLength(1);
		expect(outgrown).toBe(false);
	});

	it("should say fewer words help too, and not send a plain word elsewhere", () => {
		// GIVEN a link and a plain word that broke over the lines
		// WHEN each one's problem is listed
		const said = ["https://example.com/walks", "Geschwindigkeits-begrenzung"].map(
			(word) =>
				adviseOnce(boxFitProblems(fitWith(word, false, 65), "the hook", "its box").problems)[0]
					?.what,
		);

		// THEN both offer fewer words, and only the link can go in the post's own text
		for (const what of said) expect(what).toMatch(/fewer words/);
		expect(said[0]).toContain("copy set");
		expect(said[1]).not.toContain("copy set");
	});
});
