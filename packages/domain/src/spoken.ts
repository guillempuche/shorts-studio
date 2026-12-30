// What a script says aloud. A script with a voice-over names its voice at the top, and each line
// may switch voice, set its story moment, or pause:
//
//   voice: deep-narrator
//   language: ca
//   music: lofi piano, slow and warm
//
//   [moment: hook] You were told sleep is for the weak.
//   [voice: bright-young] [whispers] I believed it. [pause 0.6] For ten years.
//
// `[voice: …]` and `[moment: …]` hold for the rest of their line; `[pause …]` is silence put in
// between the lines' audio, since voice models don't all take a pause. Any other `[tag]` is the
// provider's emotion tag, sent as written. Headings and `<!-- notes -->` aren't read aloud.

import { Moment } from "@shorts-studio/manifest";
import { Result } from "effect";
import { SPEECH } from "./story/numbers.ts";

/** One run of speech, in one voice and moment, or a silence between them. */
export type SpokenPart =
	| {
			readonly kind: "say";
			/** The voice's name in the library; undefined is the script's own voice. */
			readonly voice: string | undefined;
			readonly moment: Moment | undefined;
			/** The words as sent, emotion tags included. */
			readonly text: string;
	  }
	| { readonly kind: "pause"; readonly seconds: number };

export interface Spoken {
	/** The script's voice, from its `voice:` line. */
	readonly voice: string | undefined;
	/** The language it's spoken in, from its `language:` line, such as `ca` or `es`. */
	readonly language: string | undefined;
	/** What music goes with it, from its `music:` line. */
	readonly music: string | undefined;
	readonly parts: ReadonlyArray<SpokenPart>;
}

const HEADER = /^(voice|language|music):\s*(.*)$/u;
const TAG = /\[(voice|moment|pause)(?:(?::\s*|\s+)([^\]]*))?\]/gu;
const isMoment = (text: string): text is Moment =>
	(Moment.literals as ReadonlyArray<string>).includes(text);

/** The script without its notes, which aren't read aloud. */
const withoutNotes = (markdown: string): string => markdown.replace(/<!--[\s\S]*?-->/gu, "");

/** The header's values, and the lines after it. */
const splitHeader = (lines: ReadonlyArray<string>) => {
	const header: { [Key in "voice" | "language" | "music"]?: string | undefined } = {};
	let first = 0;
	for (const line of lines) {
		const match = HEADER.exec(line.trim());
		// A title heading may come before the header; it isn't read aloud either way.
		if (match === null && line.trim().startsWith("#")) {
			first++;
			continue;
		}
		if (match === null) {
			if (line.trim() !== "") break;
		} else {
			header[match[1] as keyof typeof header] = match[2]?.trim() || undefined;
		}
		first++;
	}
	return { header, body: lines.slice(first) };
};

/** One line's parts: its speech, split by its pauses, in its voice and moment. */
const partsOfLine = (line: string): Result.Result<ReadonlyArray<SpokenPart>, string> => {
	const parts: Array<SpokenPart> = [];
	let voice: string | undefined;
	let moment: Moment | undefined;
	let text = "";
	const endSpeech = () => {
		const words = text.replace(/\s+/gu, " ").trim();
		if (words !== "") parts.push({ kind: "say", voice, moment, text: words });
		text = "";
	};
	let afterLastTag = 0;
	for (const match of line.matchAll(TAG)) {
		text += line.slice(afterLastTag, match.index);
		afterLastTag = match.index + match[0].length;
		const [, tag, rawArgument = ""] = match;
		const argument = rawArgument.trim();
		if (tag === "voice") {
			endSpeech();
			voice = argument;
		} else if (tag === "moment") {
			if (!isMoment(argument)) {
				return Result.fail(
					`[moment: ${argument}] isn't a story moment: use one of ${Moment.literals.join(", ")}.`,
				);
			}
			endSpeech();
			moment = argument;
		} else {
			const seconds = Number(argument.replace(/s$/u, ""));
			if (!Number.isFinite(seconds) || seconds <= 0 || seconds > SPEECH.maxPauseSec) {
				return Result.fail(
					`[pause ${argument}] isn't a pause of up to ${SPEECH.maxPauseSec} s, like [pause 0.6].`,
				);
			}
			endSpeech();
			parts.push({ kind: "pause", seconds });
		}
	}
	text += line.slice(afterLastTag);
	endSpeech();
	return Result.succeed(parts);
};

/**
 * What `markdown` says aloud, or why it can't be read: an unknown moment or a pause that isn't
 * one. A script with no `voice:` line has no voice-over.
 */
export const spokenScript = (markdown: string): Result.Result<Spoken, string> => {
	const { header, body } = splitHeader(withoutNotes(markdown).split("\n"));
	const parts: Array<SpokenPart> = [];
	for (const line of body) {
		if (line.trim() === "" || line.trim().startsWith("#")) continue;
		const lineParts = partsOfLine(line);
		if (Result.isFailure(lineParts)) return Result.fail(lineParts.failure);
		parts.push(...lineParts.success);
	}
	return Result.succeed({
		voice: header.voice,
		language: header.language,
		music: header.music,
		parts,
	});
};

/** Each voice the script speaks with, the script's own first. */
export const voicesOf = (spoken: Spoken): ReadonlyArray<string> => [
	...new Set([
		...(spoken.voice === undefined ? [] : [spoken.voice]),
		...spoken.parts.flatMap((part) =>
			part.kind === "say" && part.voice !== undefined ? [part.voice] : [],
		),
	]),
];

/** One request to a voice model: the words, the voice and the speed they're said at. */
export interface Segment {
	readonly voice: string;
	readonly text: string;
	readonly speed: number;
}

/** A segment, or a silence between segments. */
export type SegmentOrPause =
	| ({ readonly kind: "say" } & Segment)
	| { readonly kind: "pause"; readonly seconds: number };

/** `text` cut at sentence ends into pieces of at most `maxChars`; a longer sentence stays whole. */
const piecesOf = (text: string, maxChars: number): ReadonlyArray<string> => {
	const sentences = text.match(/[^.!?…]+[.!?…]*\s*/gu) ?? [text];
	const pieces: Array<string> = [];
	let piece = "";
	for (const sentence of sentences) {
		if (piece !== "" && [...piece, ...sentence].length > maxChars) {
			pieces.push(piece.trim());
			piece = "";
		}
		piece += sentence;
	}
	if (piece.trim() !== "") pieces.push(piece.trim());
	return pieces;
};

/**
 * The requests a voice-over takes: neighbouring speech in one voice and moment goes in one
 * request, so it reads as one sentence, cut at sentence ends to fit `maxChars` of the voice's
 * model; pauses stay between them.
 */
export const segmentsOf = (
	spoken: Spoken & { readonly voice: string },
	maxCharsOf: (voice: string) => number,
): ReadonlyArray<SegmentOrPause> => {
	const merged: Array<
		(SpokenPart & { readonly kind: "say" }) | (SpokenPart & { readonly kind: "pause" })
	> = [];
	for (const part of spoken.parts) {
		const previous = merged.at(-1);
		if (
			part.kind === "say" &&
			previous?.kind === "say" &&
			previous.voice === part.voice &&
			previous.moment === part.moment
		) {
			merged[merged.length - 1] = { ...previous, text: `${previous.text} ${part.text}` };
		} else {
			merged.push(part);
		}
	}
	return merged.flatMap((part): ReadonlyArray<SegmentOrPause> => {
		if (part.kind === "pause") return [part];
		const voice = part.voice ?? spoken.voice;
		const speed = (part.moment === undefined ? undefined : SPEECH.speedByMoment[part.moment]) ?? 1;
		return piecesOf(part.text, maxCharsOf(voice)).map((text) => ({
			kind: "say",
			voice,
			text,
			speed,
		}));
	});
};

/**
 * About how long `spoken` takes to say, in seconds: its words at the voices' own pace, sped up or
 * slowed by each part's moment, and its pauses. Emotion tags aren't words, so they don't count.
 */
export const spokenSeconds = (spoken: Spoken): number =>
	spoken.parts.reduce((total, part) => {
		if (part.kind === "pause") return total + part.seconds;
		const words = part.text
			.replaceAll(/\[[^\]]*\]/gu, " ")
			.split(/\s+/u)
			.filter((word) => word !== "").length;
		const speed = (part.moment === undefined ? undefined : SPEECH.speedByMoment[part.moment]) ?? 1;
		return total + (words * 60) / (SPEECH.wordsPerMinute * speed);
	}, 0);
