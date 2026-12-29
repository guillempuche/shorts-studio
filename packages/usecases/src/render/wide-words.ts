// Words wider than their box: what a check says about them, and what a look records. Takumi makes
// them fit (providers/src/long-words.ts), so a picture with one is drawn differently from before.

import type { Problem } from "@shorts-studio/kernel";
import { Effect } from "effect";
import { type BoxFit, LayoutDrawer, type PictureJob, type WideWord } from "./ports.ts";

/** Letters of a word a problem shows: enough to find it. */
const SHOWN_LETTERS = 30;

const quoted = (word: string): string => {
	const letters = Array.from(word);
	return letters.length > SHOWN_LETTERS
		? `"${letters.slice(0, SHOWN_LETTERS - 1).join("")}…"`
		: `"${word}"`;
};

/** The marks around a word that aren't part of it, such as a bracket or the end of a sentence. */
const OUTER_MARKS = /^[^\p{L}\p{N}#@]+|[^\p{L}\p{N}\p{M}]+$/gu;
const LINK = /^(?:https?:\/\/|www\.)|^[^\s@]+\.\p{L}{2,}(?:[/?:#]|$)/iu;

/** A number, with a currency sign or a short unit after it: "1,250,000,000.50", "1.250.000€". */
const NUMBER = /^\d[\d.,:'’]*(?:\p{L}{1,3}|\p{Sc})?$/u;

type WordKind = "link" | "hashtag" | "name" | "number" | "word";

const kindOf = (word: string): WordKind => {
	const bare = word.replace(OUTER_MARKS, "");
	if (LINK.test(bare)) return "link";
	if (bare.startsWith("#")) return "hashtag";
	if (bare.includes("@")) return "name";
	return NUMBER.test(bare) ? "number" : "word";
};

const ELSEWHERE = "put it in the post's text instead (copy set)";

/**
 * What to do with a word that a hyphen or a space would ruin. A handle or an email has no shorter
 * form.
 */
const KEPT_WHOLE_ADVICE: Readonly<Record<Exclude<WordKind, "word">, string>> = {
	link: `leave out any https:// and www., use a shorter link, or ${ELSEWHERE}`,
	hashtag: `use a shorter hashtag, or ${ELSEWHERE}`,
	name: ELSEWHERE,
	number: "write it shorter, as in $1.25 billion",
};

/** What makes `word` fit when Takumi draws it: a place where it may break. */
const takumiAdvice = (word: string): string => {
	const kind = kindOf(word);
	if (kind === "word") {
		return "use a shorter word, or put a hyphen or a space where it can break";
	}
	if (kind !== "hashtag") return KEPT_WHOLE_ADVICE[kind];
	// Scripts such as Arabic have no capitals.
	const breaks = /\p{Lu}|\p{Ll}/u.test(word)
		? "start each of its words with a capital, as in #MorningWalks"
		: 'join its words with "_"';
	return `${breaks}, so it can break between them, or use a shorter one`;
};

const libassAdvice = (word: string): string => {
	const kind = kindOf(word);
	return kind === "word"
		? "use a shorter word, or put a space where it can break"
		: KEPT_WHOLE_ADVICE[kind];
};

/** A problem with what to do about it kept apart, so a list can say it once (`adviseOnce`). */
export interface FitProblem extends Problem {
	readonly advice?: string;
}

/** `problems` with each advice added to the first problem it's for: the same words again only cost reading. */
export const adviseOnce = (problems: ReadonlyArray<FitProblem>): ReadonlyArray<Problem> => {
	const said = new Set<string>();
	return problems.map(({ advice, ...problem }) => {
		if (advice === undefined || said.has(advice)) return problem;
		said.add(advice);
		return { ...problem, what: `${problem.what}: ${advice}` };
	});
};

/** By how much a word is too wide, where that's known. */
const amountOf = ({ over }: WideWord): Pick<Problem, "amount" | "unit"> =>
	over === undefined ? {} : { amount: over, unit: "px" };

/** Makes the check for words too wide even at the smallest size; `suffix` ends its message. */
const cutProblemsSaying =
	(suffix: string) =>
	(fit: BoxFit, where: string): ReadonlyArray<FitProblem> =>
		fit.wideWords
			.filter((word) => word.cut)
			.map((word) => ({
				where,
				what: `${quoted(word.text)} is wider than its box, even at the smallest size${suffix}`,
				advice: takumiAdvice(word.text),
				...amountOf(word),
			}));

/** The words of `fit` that Takumi had to cut, at `where`. */
export const cutWordProblems = cutProblemsSaying(", so it's cut");

/** The same words in a box that's refused: nothing is drawn, so the message can't say they're cut. */
const unfittedWordProblems = cutProblemsSaying("");

/**
 * The problem of `fit` taking more lines than its box holds, or none. `box` is the box as the
 * message names it. A word broken over several lines may be why, so it's named too; a cut one is
 * left to `cutWordProblems`.
 */
export const tooManyLinesProblems = (
	fit: BoxFit,
	where: string,
	box: string,
): ReadonlyArray<FitProblem> => {
	if (fit.overflow === 0) return [];
	const problem = {
		where,
		what: `takes ${fit.lines} lines, more than ${box} holds`,
		amount: fit.overflow,
		unit: "px",
	};
	const broken = fit.wideWords.find((word) => !word.cut);
	if (broken === undefined) return [problem];
	const kind = kindOf(broken.text);
	return [
		{
			...problem,
			what: `${problem.what}. ${quoted(broken.text)} is wider than one line`,
			advice: `use fewer words, or ${kind === "word" ? "a shorter one" : KEPT_WHOLE_ADVICE[kind]}`,
		},
	];
};

/**
 * What stops a slide's or cover's box from being drawn (`problems`), and the words cut in one that
 * can be (`cutWords`). A box with too many lines has its cut words among its problems: they may be
 * why, and a refusal lists nothing else. `outgrown` says a wide word is in such a box: earlier
 * versions drew it past the edges, so the picture may have rendered before.
 */
export const boxFitProblems = (fit: BoxFit, where: string, box: string) => {
	const tooManyLines = tooManyLinesProblems(fit, where, box);
	return tooManyLines.length === 0
		? { problems: [], cutWords: cutWordProblems(fit, where), outgrown: false }
		: {
				problems: [...tooManyLines, ...unfittedWordProblems(fit, where)],
				cutWords: [],
				outgrown: fit.wideWords.length > 0,
			};
};

/** Why a picture that rendered before is refused now, for the end of its refusal. */
export const outgrownNote = (outgrown: boolean, picture: "slide" | "cover"): string =>
	outgrown
		? `\nEarlier versions let a word this wide run off the ${picture}'s edges. Now the ${picture} isn't drawn until it fits.`
		: "";

/** Every word of `fit` wider than its box, as problems at `where`: libass can't make any fit. */
export const libassWordProblems = (fit: BoxFit, where: string): ReadonlyArray<FitProblem> => {
	const problemOf = (word: string) => ({
		where,
		// "Can", since the box ends some way before the screen does.
		what: `${quoted(word)} is wider than the room for text, so it can run off the screen`,
		advice: libassAdvice(word),
	});
	return [
		...fit.wideWords.map((word) => ({ ...problemOf(word.text), ...amountOf(word) })),
		// Takumi wraps these by itself, so by how much they're too wide isn't measured.
		...fit.wrappedWords.map(problemOf),
	];
};

/** What a look hashes for words made to fit, or nothing. */
export type WideWordsLook = { readonly wideWords?: number };

/** The look of text with a word wider than its box. Bump when such a word is drawn differently. */
const WIDE_WORDS: WideWordsLook = { wideWords: 1 };

/** Every value `wideWordsLook` can give. */
export const WIDE_WORDS_LOOKS: ReadonlyArray<WideWordsLook> = [{}, WIDE_WORDS];

/**
 * What a look records about words wider than their box in any of `jobs`. A word's width doesn't
 * depend on the others, so one box can take the text of many pictures. Fails when it can't be
 * measured.
 */
export const wideWordsLook = Effect.fnUntraced(function* (jobs: ReadonlyArray<PictureJob>) {
	// No text needs no Takumi, which may not load here.
	const withText = jobs.filter((job) => Object.values(job.text).some((text) => text.length > 0));
	if (withText.length === 0) return {};
	const drawer = yield* LayoutDrawer;
	const fits = yield* Effect.forEach(withText, (job) => drawer.measure(job));
	return fits.flat().some((fit) => fit.wideWords.length > 0) ? WIDE_WORDS : {};
});
