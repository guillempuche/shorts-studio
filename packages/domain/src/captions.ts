// Word-timed captions: short groups of words shown while they are spoken, plus an optional
// hook title for the first seconds.
//
// Written twice from the same groups: ASS, burned into the draft by ffmpeg's `subtitles` filter
// (libass), and SRT, the format CapCut desktop imports. Limits and placement come from
// story/numbers.ts and render/numbers.ts; the evidence is in docs/research/captions.md.

import { assColour } from "./look.ts";
import { DEFAULT_LOOK } from "./manifest/look-defaults.ts";
import { FRAME } from "./manifest/numbers.ts";
import type { Word } from "./post.ts";
import { CAPTION_LAYOUT } from "./render/numbers.ts";
import { CAPTION_LIMITS, HOOK_LAYOUT } from "./story/numbers.ts";
import { ASS_UNSAFE, type TimedCaption, textTimeline } from "./text-timeline.ts";

export interface CaptionGroup {
	readonly start: number;
	readonly end: number;
	readonly text: string;
	/** The words with their own timings, for word-by-word highlighting. */
	readonly words: ReadonlyArray<Word>;
}

export interface CaptionStyle {
	/** The look's caption family. */
	readonly font: string;
	readonly fontSize: number;
	/** Colour each word as it's spoken (karaoke); off by default, see captions.md. */
	readonly highlight: boolean;
	/** Text and spoken words, as `#rrggbbaa`. */
	readonly colours: { readonly text: string; readonly accent: string };
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
	font: DEFAULT_LOOK.fonts.captions,
	fontSize: DEFAULT_LOOK.textSize,
	highlight: false,
	colours: { text: DEFAULT_LOOK.colours.text, accent: DEFAULT_LOOK.colours.accent },
};

/** The hook's size: as much larger than the captions as story/numbers.ts says, at any text size. */
export const hookFontSize = (style: CaptionStyle): number =>
	Math.round((style.fontSize * HOOK_LAYOUT.fontSize) / CAPTION_LAYOUT.fontSize);

const PUNCTUATION_END = /[.!?,;:…]$/;
/** Captions closer than this to the next one stay up until it appears, to avoid flicker. */
const BRIDGE_SEC = 0.5;

export const textOf = (words: ReadonlyArray<Word>): string => words.map((w) => w.text).join(" ");

/** Whether `after` can follow `before` in one caption: within the limits, with no pause between. */
const fits = (before: ReadonlyArray<Word>, after: ReadonlyArray<Word>): boolean =>
	before.length + after.length <= CAPTION_LIMITS.maxWords &&
	textOf([...before, ...after]).length <= CAPTION_LIMITS.maxChars &&
	(after[0] as Word).start - (before.at(-1) as Word).end < CAPTION_LIMITS.pauseSec;

/**
 * Groups words into captions within the reading limits, untimed. Generic, so words carrying their
 * transcript index (caption edits) keep it.
 */
export const wordGroups = <W extends Word>(words: ReadonlyArray<W>): Array<Array<W>> => {
	const raw: Array<Array<W>> = [];
	let current: Array<W> = [];
	words.forEach((word, i) => {
		const next = words[i + 1];
		// Start a new caption rather than overflow the two lines.
		if (current.length > 0 && textOf([...current, word]).length > CAPTION_LIMITS.maxChars) {
			raw.push(current);
			current = [];
		}
		current.push(word);
		const first = current[0] as W;
		const breakHere =
			next === undefined ||
			current.length >= CAPTION_LIMITS.maxWords ||
			word.end - first.start >= CAPTION_LIMITS.maxSec ||
			next.start - word.end >= CAPTION_LIMITS.pauseSec ||
			PUNCTUATION_END.test(word.text);
		if (breakHere) {
			raw.push(current);
			current = [];
		}
	});

	// A word on its own is hard to follow, unless it ends the audio. It joins a neighbouring
	// caption only within the limits and without a pause between them, so no caption spans one.
	const merged: Array<Array<W>> = [];
	let carried: Array<W> = [];
	raw.forEach((rawGroup, i) => {
		const group = [...carried, ...rawGroup];
		carried = [];
		const previous = merged.at(-1);
		const next = raw[i + 1];
		if (group.length === 1 && next !== undefined) {
			if (previous !== undefined && fits(previous, group)) {
				previous.push(...group);
				return;
			}
			// A full caption gives up its last word instead, if it keeps two and that word doesn't
			// end a phrase.
			const lent = previous?.at(-1);
			if (
				previous !== undefined &&
				lent !== undefined &&
				previous.length > 2 &&
				!PUNCTUATION_END.test(lent.text) &&
				fits([lent], group)
			) {
				previous.pop();
				merged.push([lent, ...group]);
				return;
			}
			// Or it opens the caption after it.
			if (fits(group, next)) {
				carried = group;
				return;
			}
		}
		merged.push(group);
	});
	return merged;
};

/**
 * Times each group from the words it shows: long enough to read, bridged to the next caption when
 * the gap is short, and never overlapping it.
 */
export const timeGroups = <W extends Word>(
	groups: ReadonlyArray<ReadonlyArray<W>>,
): ReadonlyArray<Omit<CaptionGroup, "words"> & { readonly words: ReadonlyArray<W> }> =>
	groups.map((group, i) => {
		const start = (group[0] as Word).start;
		const spokenEnd = (group.at(-1) as Word).end;
		const next = groups[i + 1];
		const nextStart = next === undefined ? Number.POSITIVE_INFINITY : (next[0] as Word).start;
		// Long enough to read (characters per second, and a floor), without overlapping the next.
		const readable = Math.max(
			CAPTION_LIMITS.minSec,
			textOf(group).length / CAPTION_LIMITS.maxCharsPerSec,
		);
		let end = Math.max(spokenEnd, start + readable);
		if (nextStart - spokenEnd < BRIDGE_SEC) end = Math.max(end, nextStart);
		end = Math.min(end, nextStart);
		return { start, end, text: textOf(group), words: group };
	});

/** Groups words into captions within the reading limits, and times them. */
export const groupCaptions = (words: ReadonlyArray<Word>): ReadonlyArray<CaptionGroup> =>
	timeGroups(wordGroups(words));

/** ceil(frame·100/fps) in integers, so no floating-point error moves a frame's start. */
const frameStartCs = (frame: number): number =>
	Math.floor((frame * 100 + FRAME.fps - 1) / FRAME.fps);

/**
 * One centisecond before frame `frame` starts: ffmpeg gives libass frame times cut to whole ms
 * (frame 111 is 3.699 s), so a time on the frame itself could show a frame late. Frame 0 can't
 * start earlier than 0.
 */
const assCs = (frame: number): number => Math.max(0, frameStartCs(frame) - 1);

const assFrameTime = (frame: number): string => {
	const cs = assCs(frame);
	const h = Math.floor(cs / 360_000);
	const m = Math.floor((cs % 360_000) / 6000);
	const s = Math.floor((cs % 6000) / 100);
	return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};

/**
 * Centiseconds from frame `from` to frame `to`, as `assFrameTime` writes them. Counted between
 * the written times, so a caption clamped to start at 0 still switches words on their frames.
 */
const csBetween = (from: number, to: number): number => Math.max(0, assCs(to) - assCs(from));

const srtTime = (seconds: number): string => {
	const ms = Math.round(seconds * 1000);
	const h = Math.floor(ms / 3_600_000);
	const m = Math.floor((ms % 3_600_000) / 60_000);
	const s = Math.floor((ms % 60_000) / 1000);
	return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};

/** ASS reads braces and backslashes as commands, so caption text can't contain them. */
const assText = (text: string): string => text.replace(ASS_UNSAFE, "").replace(/\n/g, "\\N");

/**
 * Each word preceded by a karaoke tag lasting until the next word starts. A word turns the
 * highlight colour on the frame `textAt` counts it spoken.
 */
const karaoke = (caption: TimedCaption): string =>
	caption.words
		.map((word, i) => {
			const until = caption.words[i + 1]?.frame ?? caption.endFrame;
			const lead = i === 0 ? csBetween(caption.startFrame, word.frame) : 0;
			return `${lead > 0 ? `{\\k${lead}}` : ""}{\\k${csBetween(word.frame, until)}}${assText(word.text)}`;
		})
		.join(" ");

/**
 * The ASS file for the captions and hook. `fontName` is the family libass matches, which can
 * differ from the look's (a font file's legacy family name, see font-file.ts).
 */
export const toAss = (
	groups: ReadonlyArray<CaptionGroup>,
	style: CaptionStyle = DEFAULT_CAPTION_STYLE,
	hook?: string,
	fontName: string = style.font,
): string => {
	const text = assColour(style.colours.text);
	// In karaoke, text shows in the secondary colour and turns primary as it's spoken.
	const primary = style.highlight ? assColour(style.colours.accent) : text;
	const timeline = textTimeline(groups, style, hook);
	return [
		"[Script Info]",
		"ScriptType: v4.00+",
		"PlayResX: 1080",
		"PlayResY: 1920",
		"WrapStyle: 0",
		"ScaledBorderAndShadow: yes",
		"",
		"[V4+ Styles]",
		"Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
		// A change to these styles or the timing changes how drafts look: bump ASS_VERSION
		// (packages/providers/src/ffmpeg-render.ts) so drafts render again.
		// Bold text in the look's colour, black outline, centred, its bottom edge above every platform's bottom zone.
		`Style: Caption,${fontName},${style.fontSize},${primary},${text},&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,6,2,2,${CAPTION_LAYOUT.marginLeft},${CAPTION_LAYOUT.marginRight},${CAPTION_LAYOUT.marginBottom},1`,
		// The hook title: top centre, below the platforms' top zone.
		`Style: Hook,${fontName},${hookFontSize(style)},${text},${text},&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,7,2,8,${CAPTION_LAYOUT.marginLeft},${CAPTION_LAYOUT.marginRight},${HOOK_LAYOUT.marginTop},1`,
		"",
		"[Events]",
		"Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
		...(timeline.hook
			? [
					`Dialogue: 1,${assFrameTime(0)},${assFrameTime(timeline.hook.endFrame)},Hook,,0,0,0,,${assText(timeline.hook.text)}`,
				]
			: []),
		...timeline.captions.map(
			(caption) =>
				`Dialogue: 0,${assFrameTime(caption.startFrame)},${assFrameTime(caption.endFrame)},Caption,,0,0,0,,${style.highlight ? karaoke(caption) : assText(caption.text)}`,
		),
		"",
	].join("\n");
};

export const toSrt = (groups: ReadonlyArray<CaptionGroup>): string =>
	groups
		.map((g, i) => `${i + 1}\n${srtTime(g.start)} --> ${srtTime(g.end)}\n${g.text}\n`)
		.join("\n");

/** One caption read back from an SRT file: a caption group without its words. */
export type SrtCue = Pick<CaptionGroup, "start" | "end" | "text">;

const SRT_TIMES = /^(\d+):(\d{2}):(\d{2}),(\d{3}) --> (\d+):(\d{2}):(\d{2}),(\d{3})$/;

const secondsOf = (h: string, m: string, s: string, ms: string): number =>
	Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;

/** The captions `toSrt` wrote, in order. A block without a times line is skipped. */
export const fromSrt = (srt: string): ReadonlyArray<SrtCue> =>
	srt
		.replace(/\r\n/g, "\n")
		.split(/\n{2,}/)
		.flatMap((block) => {
			// A block is the cue's number, its times line, then the text's lines.
			const [, times, ...text] = block.trim().split("\n");
			const match = times?.match(SRT_TIMES);
			if (match === null || match === undefined) return [];
			const [, h1 = "", m1 = "", s1 = "", ms1 = "", h2 = "", m2 = "", s2 = "", ms2 = ""] = match;
			return [
				{
					start: secondsOf(h1, m1, s1, ms1),
					end: secondsOf(h2, m2, s2, ms2),
					text: text.join("\n"),
				},
			];
		});
