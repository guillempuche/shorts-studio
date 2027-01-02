// The problems with a draft found without rendering it: captions over their reading limits, beats
// with nothing to show, cuts close to a caption's edges, emoji under ASS, and text past its box,
// measured with Takumi. `draft check` reports them, and `draft render` lists them in its result
// without failing.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { EditedCaption } from "@shorts-studio/domain/caption-edits";
import {
	assEmojiProblems,
	type CheckedBeat,
	cutProblems,
	emptyBeatProblems,
	withoutEmoji,
} from "@shorts-studio/domain/draft-checks";
import { needsCrop } from "@shorts-studio/domain/images/crop";
import { captionLimitProblems, captionWhere } from "@shorts-studio/domain/story/caption-checks";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import { agentStep, type NextStep, type Problem } from "@shorts-studio/kernel";
import type { Beat, Context, Post } from "@shorts-studio/manifest";
import { currentReview, FRAME, postDir } from "@shorts-studio/manifest";
import { Effect } from "effect";
import { FOCUS_WORDS } from "./images/photo-crop.ts";
import { inspectFile } from "./operations/image-import-folder.ts";
import { type BoxFit, type DraftText, LayoutDrawer, type TextRenderer } from "./render/ports.ts";
import {
	adviseOnce,
	cutWordProblems,
	type FitProblem,
	libassWordProblems,
	tooManyLinesProblems,
} from "./render/wide-words.ts";

/** What a beat shows, as far as its files go: its clip when it has one, else its image. */
const pictureOf = (dir: string, beat: Beat): CheckedBeat["picture"] => {
	if (beat.clip !== undefined) return existsSync(join(dir, beat.clip.file)) ? "clip" : "clip-gone";
	return beat.image !== undefined && existsSync(join(dir, beat.image.file)) ? "image" : "none";
};

const checkedBeats = (ctx: Context, post: Post): ReadonlyArray<CheckedBeat> => {
	const dir = postDir(ctx, post.slug);
	return (post.beats?.items ?? []).map((beat) => ({
		index: beat.index,
		start: beat.start,
		end: beat.end,
		picture: pictureOf(dir, beat),
	}));
};

/**
 * The beats that show a picture stretched: not 9:16 and with no crop, as imports were before they
 * were cropped. Its look stays as the user may have approved it until `image crop` sets one.
 */
const stretchedBeats = (ctx: Context, post: Post): ReadonlyArray<number> =>
	(post.beats?.items ?? []).flatMap((beat) => {
		const { index, image } = beat;
		// A beat with a clip, or one being made, doesn't show its picture, or can't change it yet.
		const hasClip = beat.clip !== undefined || beat.clipRequest !== undefined;
		if (image === undefined || image.focus !== undefined || hasClip) return [];
		const size = inspectFile(join(postDir(ctx, post.slug), image.file)).facts;
		return size !== undefined && needsCrop(size) ? [index] : [];
	});

const stretchedProblems = (beats: ReadonlyArray<number>): ReadonlyArray<Problem> =>
	beats.map((beat) => ({
		where: `beat ${beat}`,
		what: "its picture isn't 9:16 and is stretched to fit, so people look thinner or wider than they are; image crop keeps its shape",
	}));

/** Where a problem of the hook is, as every check names it. */
const HOOK = "the hook";

/**
 * `text` as libass can put it on lines: it breaks at spaces and line ends, not at a no-break
 * space, and shows no emoji.
 */
const libassWords = (text: string): ReadonlyArray<string> =>
	withoutEmoji(text)
		.split(/[ \n]+/)
		.filter(Boolean);

/**
 * The letters of the captions and hook that the captions' fonts lack. Takumi falls back through
 * the whole chain and draws the rest as boxes; libass gets only the caption family's files and
 * takes the rest from a system font.
 */
const missingLettersOf = Effect.fnUntraced(function* (text: DraftText, renderer: TextRenderer) {
	const drawer = yield* LayoutDrawer;
	const { chains } = text.fonts;
	const fonts =
		renderer === "ass"
			? { ...text.fonts, chains: { ...chains, captions: chains.captions.slice(0, 1) } }
			: text.fonts;
	const shown = [text.hook ?? "", ...text.groups.map((group) => group.text)].join(" ");
	return yield* drawer.missingLetters(shown, fonts, "captions");
});

/** Letters a message shows: enough to know the script. */
const SHOWN_LETTERS = 10;

/** Says the texts with `letters` weren't measured: Takumi lacks the system font libass uses. */
const unmeasuredNote = (wheres: ReadonlyArray<string>, letters: ReadonlyArray<string>): string => {
	const captions = wheres.filter((where) => where !== HOOK);
	const texts = [
		...(wheres.includes(HOOK) ? [HOOK] : []),
		...(captions.length > 1 ? [`${captions.length} captions`] : captions),
	].join(" and ");
	const shown = `${letters.slice(0, SHOWN_LETTERS).join(" ")}${letters.length > SHOWN_LETTERS ? " …" : ""}`;
	return `the width of ${texts}: the caption font lacks ${shown}, so this computer's own font draws them, which can't be measured. Look at them in the draft`;
};

/**
 * Text past its box in the caption layout, measured with Takumi for either text renderer: the
 * hook once, and each caption. With ASS it's Takumi's reading of libass's wrapping, from the same
 * font files and sizes, except that libass can't make a word wider than its box fit, and draws
 * letters its font lacks from a system font. What couldn't be measured is in `notChecked`:
 * texts with such letters, or everything where Takumi doesn't load.
 */
const fitProblems = (
	text: DraftText,
	captions: ReadonlyArray<EditedCaption>,
	renderer: TextRenderer,
) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const missingLetters = yield* missingLettersOf(text, renderer);
		const job = { layout: text.layout, look: text.look, fonts: text.fonts, size: FRAME };
		const hook = shownHook(text.hook);
		const withAss = renderer === "ass";
		const texts = [
			...(hook === undefined
				? []
				: [{ where: HOOK, shown: hook, text: { hook: withAss ? libassWords(hook) : hook } }]),
			...captions.map((caption) => ({
				where: captionWhere(caption),
				shown: caption.text,
				// Takumi keeps a transcript's word together, even one that holds a space.
				text: {
					caption: withAss ? libassWords(caption.text) : caption.words.map((word) => word.text),
				},
			})),
		];

		// libass draws a missing letter from a system font, whose widths Takumi can't know.
		const isMeasurable = ({ shown }: { readonly shown: string }): boolean =>
			!(withAss && missingLetters.some((letter) => withoutEmoji(shown).includes(letter)));

		const problemsOf = (fit: BoxFit, where: string): ReadonlyArray<FitProblem> => {
			const tooWide = (withAss ? libassWordProblems : cutWordProblems)(fit, where);
			// libass keeps a too-wide word on one line, so it won't draw the lines measured here.
			const linesKnown = !withAss || tooWide.length === 0;
			return linesKnown ? [...tooWide, ...tooManyLinesProblems(fit, where, "its box")] : tooWide;
		};

		const found = yield* Effect.forEach(texts.filter(isMeasurable), ({ where, text: boxText }) =>
			Effect.map(drawer.measure({ ...job, text: boxText }), (fits) =>
				fits.flatMap((fit) => problemsOf(fit, where)),
			),
		);

		const unmeasured = texts.filter((each) => !isMeasurable(each));
		const unmeasuredLetters = missingLetters.filter((letter) =>
			unmeasured.some(({ shown }) => withoutEmoji(shown).includes(letter)),
		);

		return {
			problems: adviseOnce(found.flat()),
			notChecked:
				unmeasured.length === 0
					? []
					: [
							unmeasuredNote(
								unmeasured.map(({ where }) => where),
								unmeasuredLetters,
							),
						],
			missingLetters,
		};
	}).pipe(
		Effect.catch((error) =>
			Effect.succeed({
				problems: [] as ReadonlyArray<Problem>,
				notChecked: [`text past its box: ${error.message}`],
				missingLetters: [] as ReadonlyArray<string>,
			}),
		),
	);

/**
 * The calls that fix what a check found, one for each kind of problem: an agent repeats it for
 * each place a problem names. Then the render, which checks again.
 */
const fixSteps = (
	ctx: Context,
	current: Post,
	found: {
		/** Captions over their limits, or across a cut. */
		readonly breaks: ReadonlyArray<Problem>;
		readonly beats: ReadonlyArray<CheckedBeat>;
		/** The hook and captions with emoji, or past their box. */
		readonly texts: ReadonlyArray<Problem>;
		/** The beats whose picture is stretched. */
		readonly stretched: ReadonlyArray<number>;
	},
): ReadonlyArray<NextStep> => {
	const { slug, script } = current;
	const approved = currentReview(current)?.decision === "approve";
	const post = { post: slug };
	const emptyBeats = found.beats.filter((beat) => beat.picture === "none");
	const clipGone = found.beats.find((beat) => beat.picture === "clip-gone");
	return [
		...(found.texts.some(({ where }) => where === HOOK)
			? [
					agentStep(
						"script_set",
						// `script set` takes a hook only with a script. The same one keeps its approval.
						{
							...post,
							file: script === undefined ? "<script.md>" : join(postDir(ctx, slug), script.file),
							hook: "<hook>",
						},
						{ note: "the same script, with a hook that fits" },
					),
				]
			: []),
		...(found.texts.some(({ where }) => where !== HOOK)
			? [
					agentStep(
						"caption_fix",
						{ ...post, word: "<word>", text: "<text>" },
						{ note: "each caption word a problem names, by its number" },
					),
				]
			: []),
		...(found.breaks.length > 0
			? [
					agentStep(
						"caption_break",
						{ ...post, afterWord: "<word>" },
						{ note: "splits a caption that's over a limit or runs across a cut" },
					),
				]
			: []),
		...found.stretched.map((beat) =>
			agentStep(
				"image_crop",
				{ ...post, beat, focus: "0.5,0.5" },
				{
					note: `${approved ? "ask the user first: they approved this draft as it looks, and cropping it needs their review again. It " : ""}shows the picture's centre in its own shape; ${FOCUS_WORDS}`,
				},
			),
		),
		...(emptyBeats.length > 0
			? [
					agentStep(
						"image_generate",
						{ ...post, beat: emptyBeats.map((beat) => beat.index).join(","), dryRun: true },
						{ note: "or image import, for pictures the user has" },
					),
				]
			: []),
		...(clipGone === undefined
			? []
			: [
					agentStep("clip_import", {
						...post,
						beat: clipGone.index,
						file: "<video>",
						origin: "<origin>",
					}),
				]),
		agentStep("draft_render", post, {
			note: "once they're fixed. A problem the user has seen and is happy with can stay",
		}),
	];
};

/**
 * Everything wrong with a post's draft that shows without rendering it, the calls that fix it,
 * and what couldn't be checked: captions over their limits, empty beats, stretched
 * pictures, cuts close to a caption's edges, emoji with ASS, and text past its box.
 */
export const draftProblems = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	{ text, captions }: { text: DraftText; captions: ReadonlyArray<EditedCaption> },
	renderer: TextRenderer,
) {
	const beats = checkedBeats(ctx, post);
	const limits = captionLimitProblems(captions);
	const cuts = cutProblems(captions, beats);
	const emoji = renderer === "ass" ? assEmojiProblems(captions, shownHook(text.hook)) : [];
	const fit = yield* fitProblems(text, captions, renderer);
	const stretched = stretchedBeats(ctx, post);
	const problems = [
		...limits,
		...emptyBeatProblems(beats),
		...stretchedProblems(stretched),
		...cuts,
		...emoji,
		...fit.problems,
	];
	return {
		problems,
		steps: fixSteps(ctx, post, {
			breaks: [...limits, ...cuts],
			beats,
			texts: [...emoji, ...fit.problems],
			stretched,
		}),
		notChecked: fit.notChecked,
		missingLetters: fit.missingLetters,
	};
});
