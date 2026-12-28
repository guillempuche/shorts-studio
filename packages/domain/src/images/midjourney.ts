// Midjourney, as the user's own app: it has no API and its terms forbid automating it
// (docs/providers.md#midjourney), so shorts-studio only writes text to paste and reads the files
// the user downloaded. This holds its rules: the parameters a pasted line ends with, how its
// download names and the prompt it writes into a PNG read, and how a download finds its beat.
//
// Names and written prompts aren't documented by Midjourney; the shapes here are the ones
// community tools read (`<name>_<prompt>_<job uuid>_<0–3>.png`, a `Description` text chunk ending
// in `Job ID: <uuid>`), seen in one V9 download of another user's image, 2026-12-28. The name is
// the image's creator's, not whoever downloaded it. Matching tries the written prompt first and the
// name second, so either may change without losing the other.

import { Schema } from "effect";

export const MIDJOURNEY = {
	/** Pinned, so `attempt report` compares one model, whatever the user's default is. */
	version: "9",
	aspectRatio: "9:16",
	/** V9's longest prompt; longer ones are cut by Midjourney itself. */
	maxLineLength: 4096,
	/** How far from 9:16 a download may be before it would show stretched. */
	ratioTolerance: 0.02,
	/** A beat's own prompt shorter than this matches only by its whole line: it's too common. */
	minPromptToMatch: 30,
	/** A name's prompt part shorter than this, in letters and digits, says too little to match. */
	minNameToMatch: 12,
} as const;

/** The parameters every exported line ends with, after an optional `--no`. */
export const LINE_PARAMETERS = `--ar ${MIDJOURNEY.aspectRatio} --v ${MIDJOURNEY.version}`;

/**
 * Text as it can be pasted: one line, and no `--` or `::`, which Midjourney would read as a
 * parameter or a weight.
 */
export const pasteable = (text: string): string =>
	text
		.replace(/--+|::/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();

/** Whether `text` had something `pasteable` takes out besides spacing. */
export const lostInPaste = (text: string): boolean => /--|::/u.test(text);

/**
 * Text folded for comparing: pasteable, links and `<…>` tokens at the start dropped (attached image
 * prompts sit there), accents and case folded, spacing collapsed.
 */
export const folded = (text: string): string =>
	pasteable(text)
		.replace(/^(?:(?:https?:\/\/\S+|<[^>]*>)\s*)+/iu, "")
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.trim();

/** A prompt as its end compares: folded, without trailing punctuation a sentence may add. */
const promptKey = (prompt: string): string => folded(prompt).replace(/[\s.,;:!?]+$/u, "");

/** Letters and digits only, folded: how a download's name and a prompt are compared. */
export const nameKey = (text: string): string => folded(text).replace(/[^a-z0-9]+/gu, "");

// --- What a download says ------------------------------------------------------------------

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** A job id: what Midjourney names one run of four images by. */
export const JobId = Schema.String.check(Schema.isUUID());

export interface DownloadName {
	/** The display name and the prompt, as the name spells them. */
	readonly stem: string;
	readonly jobId: string;
	/** Which of the job's images, when the name says. */
	readonly index?: number;
}

const DOWNLOAD_NAME = new RegExp(
	`^(?<stem>.*?)[_ -]?(?<job>${UUID})(?:[_ -](?<index>\\d{1,2}))?(?: ?\\(\\d+\\))?$`,
	"iu",
);

/** A display name, a `_`, then a prompt: a letter or digit on both sides of the `_`. */
const NAME_AND_PROMPT = /[\p{L}\p{N}].*_.*[\p{L}\p{N}]/u;

/**
 * What a download's name says, without its extension. Undefined for a name that isn't
 * Midjourney's: one with no job id, or a UUID alone or after one word, as phones and apps name
 * the user's own photos.
 */
export const downloadNameOf = (base: string): DownloadName | undefined => {
	const groups = DOWNLOAD_NAME.exec(base)?.groups;
	const stem = groups?.["stem"] ?? "";
	if (groups === undefined || !NAME_AND_PROMPT.test(stem)) return undefined;
	const index = groups["index"];
	return {
		stem,
		jobId: (groups["job"] ?? "").toLowerCase(),
		...(index === undefined ? {} : { index: Number(index) }),
	};
};

export interface WrittenPrompt {
	/** The prompt, without its parameters or job id. */
	readonly prompt: string;
	readonly jobId?: string;
	/** The model it names, e.g. `midjourney-v9`; none when the prompt names no version. */
	readonly model?: string;
}

/** The prompt Midjourney wrote into a download, as `Description` or XMP's description. */
export const writtenPromptOf = (description: string): WrittenPrompt => {
	const job = new RegExp(`\\s*Job ID:\\s*(${UUID})\\s*$`, "iu").exec(description);
	const text = job === null ? description : description.slice(0, job.index);
	// Parameters start at the first ` --name`; an exported line has no `--` before them.
	const parameters = /\s--[a-z]/iu.exec(text);
	const version = /--(?:v|version)\s+(\d+(?:\.\d+)?)/iu.exec(text)?.[1];
	const niji = /--niji(?:\s+(\d+))?/iu.exec(text);
	const model =
		niji !== null
			? `midjourney-niji-${niji[1] ?? "default"}`
			: version === undefined
				? undefined
				: `midjourney-v${version}`;
	return {
		prompt: (parameters === null ? text : text.slice(0, parameters.index)).trim(),
		...(job?.[1] === undefined ? {} : { jobId: job[1].toLowerCase() }),
		...(model === undefined ? {} : { model }),
	};
};

/** The model a download records: the version its prompt names, else the one exports pin. */
export const modelOf = (written: WrittenPrompt | undefined): string =>
	written?.model ?? `midjourney-v${MIDJOURNEY.version}`;

// --- What was exported ---------------------------------------------------------------------

/** The look a line was written with, as an image's attempt records it; empty when it had none. */
export const ExportedLook = Schema.Struct({
	world: Schema.optionalKey(Schema.String),
	style: Schema.optionalKey(Schema.String),
	avoid: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ExportedLook = typeof ExportedLook.Type;

/**
 * A picture an export copied: a character's (`maria-2.jpg`) or its world's (`style-1.jpg`), and the
 * hash of its bytes, since a later export deletes it only while it is still that copy. The record
 * can be edited by hand, so a name can't hold a path.
 */
export const CopiedPicture = Schema.Struct({
	file: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*-\d+\.jpg$/u)),
	hash: Schema.String,
});
export type CopiedPicture = typeof CopiedPicture.Type;

/** One beat's line in an export, and the beat's own prompt it was made from. */
export const ExportedBeat = Schema.Struct({
	beat: Schema.Int,
	prompt: Schema.String,
	/** The line to paste, without its parameters. */
	text: Schema.String,
	look: Schema.optionalKey(ExportedLook),
	/** The pictures copied for the user to upload with it. */
	pictures: Schema.optionalKey(Schema.Array(CopiedPicture)),
});
export type ExportedBeat = typeof ExportedBeat.Type;

/** `midjourney/export.json` in a post's folder: what was last exported, and lines before it. */
export const ExportRecord = Schema.Struct({
	at: Schema.String,
	beats: Schema.Array(ExportedBeat),
	/** Each beat's earlier lines, so a download made from one reads as stale, not unknown. */
	earlier: Schema.optionalKey(Schema.Array(ExportedBeat)),
});
export type ExportRecord = typeof ExportRecord.Type;

/** The record after exporting `beats` at `at`: lines that changed join the earlier ones. */
export const nextRecord = (
	before: ExportRecord | undefined,
	beats: ReadonlyArray<ExportedBeat>,
	at: string,
): ExportRecord => {
	// Keyed by beat and text, joined by a NUL no line holds.
	const now = new Set(beats.map((beat) => `${beat.beat}\u0000${beat.text}`));
	const exported = new Set(beats.map((beat) => beat.beat));
	// Only a beat exported again with another line has a line to keep as earlier.
	const replaced = (before?.beats ?? []).filter((line) => exported.has(line.beat));
	const earlier = [...(before?.earlier ?? []), ...replaced].filter(
		(line, i, all) =>
			!now.has(`${line.beat}\u0000${line.text}`) &&
			all.findIndex((other) => other.beat === line.beat && other.text === line.text) === i,
	);
	// A beat left out of this export keeps its line from the last one.
	const kept = (before?.beats ?? []).filter((line) => !beats.some((b) => b.beat === line.beat));
	return {
		at,
		beats: [...kept, ...beats].sort((a, b) => a.beat - b.beat),
		...(earlier.length === 0 ? {} : { earlier }),
	};
};

/**
 * The exported line a download on `beat` was made from: the one its written prompt equals, the
 * beat's own first since beats in two worlds can have the same line, else the beat's last one.
 * Undefined when neither was exported.
 */
export const exportedLineOf = (
	record: ExportRecord,
	beat: number,
	written: WrittenPrompt | undefined,
): ExportedBeat | undefined => {
	const text = written === undefined ? undefined : promptKey(written.prompt);
	const sameText = [...record.beats, ...(record.earlier ?? [])].filter(
		(line) => promptKey(line.text) === text,
	);
	return (
		sameText.find((line) => line.beat === beat) ??
		sameText[0] ??
		record.beats.find((line) => line.beat === beat)
	);
};

// --- Matching a download to a beat ---------------------------------------------------------

/** A prompt a beat had before, and its exported line when it had one. */
export interface EarlierPrompt {
	readonly prompt: string;
	readonly line?: string;
}

/** What matching knows of a beat: its prompt now, the lines exported from it, and older prompts. */
export interface BeatToMatch {
	readonly beat: number;
	readonly prompt: string;
	/** Its exported lines made from its prompt as it is now, in any style, without parameters. */
	readonly lines: ReadonlyArray<string>;
	/** Prompts it had before, to tell a stale download from an unknown one. */
	readonly earlier: ReadonlyArray<EarlierPrompt>;
}

/** What a download offers to match on. */
export interface Download {
	readonly written?: WrittenPrompt;
	readonly name?: DownloadName;
}

export type Match =
	| { readonly kind: "beat"; readonly beat: number; readonly by: "line" | "prompt" | "name" }
	| { readonly kind: "ambiguous"; readonly beats: ReadonlyArray<number> }
	| { readonly kind: "stale"; readonly beat: number }
	| { readonly kind: "none" };

/**
 * Whether `text` starts with `start` and goes on, if at all, only after the sentence ends there:
 * the export always ends a beat's prompt with a full stop before what it adds.
 */
const startsAtBoundary = (text: string, start: string): boolean =>
	text.startsWith(start) && /^(?:$|[.!?]+(?:\s|$))/u.test(text.slice(start.length));

/** The match for the beats `found`, one or more: a beat, or several that can't be told apart. */
const matchOf = (
	found: ReadonlyArray<BeatToMatch>,
	by: "line" | "prompt" | "name",
): Extract<Match, { readonly kind: "beat" | "ambiguous" }> => {
	const [first, ...others] = found.map((b) => b.beat);
	return first !== undefined && others.length === 0
		? { kind: "beat", beat: first, by }
		: { kind: "ambiguous", beats: found.map((b) => b.beat) };
};

/**
 * Which beat a written prompt belongs to: the one with that exact line, else the one whose prompt,
 * current or earlier, is the longest the written one starts with. Prompts are measured, not lines:
 * a line also holds its style, so a prompt moved to another beat would lose to its own old line.
 */
const byWrittenPrompt = (written: string, beats: ReadonlyArray<BeatToMatch>): Match => {
	const text = promptKey(written);
	const byLine = beats.filter((b) => b.lines.some((line) => promptKey(line) === text));
	if (byLine.length > 0) return matchOf(byLine, "line");

	const startsWritten = (key: string) =>
		key.length >= MIDJOURNEY.minPromptToMatch && startsAtBoundary(text, key);
	const current = beats
		.map((beat) => ({ beat, key: promptKey(beat.prompt) }))
		.filter(({ key }) => startsWritten(key));
	// An earlier prompt too short to match by itself is still known by its whole line.
	const earlier = beats
		.flatMap((beat) =>
			beat.earlier.map(({ prompt, line }) => ({ beat, key: promptKey(prompt), line })),
		)
		.filter(
			({ key, line }) =>
				key === text ||
				startsWritten(key) ||
				(line !== undefined && (promptKey(line) === text || startsWritten(promptKey(line)))),
		);
	const candidates = [...current, ...earlier];
	const longest = Math.max(0, ...candidates.map(({ key }) => key.length));
	const best = candidates.filter(({ key }) => key.length === longest);
	return matchOrStale(best, beats, "prompt");
};

/**
 * The match for the prompts that fit a download best: the beats that have one of them now, else
 * the beat that had it is stale. So a prompt moved to another beat takes its downloads along, even
 * one too short to match by itself.
 */
const matchOrStale = (
	best: ReadonlyArray<{ readonly beat: BeatToMatch; readonly key: string }>,
	beats: ReadonlyArray<BeatToMatch>,
	by: "prompt" | "name",
): Match => {
	const [first] = best;
	if (first === undefined) return { kind: "none" };
	const keys = new Set(best.map(({ key }) => key));
	const owners = beats.filter((beat) => keys.has(promptKey(beat.prompt)));
	return owners.length > 0 ? matchOf(owners, by) : { kind: "stale", beat: first.beat.beat };
};

/** The stem, and what follows each of its `_`: one of them starts where the prompt does. */
const tailsOf = (stem: string): ReadonlyArray<string> => [
	stem,
	...[...stem.matchAll(/_/gu)].map((m) => stem.slice(m.index + 1)),
];

/**
 * Which beat a name's stem belongs to. The display name before the prompt may hold `_` too, so
 * every tail that starts after a `_` is tried; Midjourney cuts long names, so a tail may stop
 * short of the text, or run on into the parameters. A name that agrees for longer with a prompt a
 * beat had before goes to the beat that has that prompt now, or is stale when none does; one cut
 * before the two differ can't tell, and goes to the beat whose prompt it fits now.
 */
const byName = (stem: string, beats: ReadonlyArray<BeatToMatch>): Match => {
	const tails = tailsOf(stem)
		.map(nameKey)
		.filter((tail) => tail.length >= MIDJOURNEY.minNameToMatch);
	// How many letters agree, 0 when it doesn't fit. A name may run past a whole exported line, into
	// its parameters, but past a beat's own prompt only if that is how the line goes on: another
	// post's longer prompt mustn't match.
	const lettersAgreed = (text: string, isWholeLine: boolean): number => {
		const key = nameKey(text);
		if (key.length < MIDJOURNEY.minNameToMatch) return 0;
		return Math.max(
			0,
			...tails.map((tail) =>
				key.startsWith(tail) ? tail.length : isWholeLine && tail.startsWith(key) ? key.length : 0,
			),
		);
	};
	const mostAgreed = (prompt: string, lines: ReadonlyArray<string>) =>
		Math.max(lettersAgreed(prompt, false), ...lines.map((line) => lettersAgreed(line, true)));

	const current = beats
		.map((beat) => ({ beat, letters: mostAgreed(beat.prompt, beat.lines) }))
		.filter(({ letters }) => letters > 0);

	const longestNow = Math.max(0, ...current.map(({ letters }) => letters));
	const earlier = beats.flatMap((beat) =>
		beat.earlier.map(({ prompt, line }) => ({
			beat,
			key: promptKey(prompt),
			letters: mostAgreed(prompt, line === undefined ? [] : [line]),
		})),
	);
	const longestEarlier = Math.max(0, ...earlier.map(({ letters }) => letters));
	if (longestEarlier > longestNow) {
		const best = earlier.filter(({ letters }) => letters === longestEarlier);
		return matchOrStale(best, beats, "name");
	}
	return current.length === 0
		? { kind: "none" }
		: matchOf(
				current.map(({ beat }) => beat),
				"name",
			);
};

/**
 * Whether a download's written prompt was made from beat prompt `prompt`, for a beat the user
 * named: the prompt starts it and ends at a sentence. No length floor, unlike matching among
 * beats, since the user already chose the beat.
 */
export const madeFromBeatPrompt = (written: string, prompt: string): boolean =>
	startsAtBoundary(promptKey(written), promptKey(prompt));

/** Which beat a download goes to: by the prompt written into it, else by its name. */
export const matchDownload = (
	{ written, name }: Download,
	beats: ReadonlyArray<BeatToMatch>,
): Match => {
	if (written !== undefined && written.prompt !== "") return byWrittenPrompt(written.prompt, beats);
	return name === undefined ? { kind: "none" } : byName(name.stem, beats);
};

/**
 * The beat a near-miss most likely belongs to: the one sharing the longest start with the
 * download's prompt, or with any tail of its name. Undefined when none shares 8 letters or more.
 */
export const closestBeat = (
	download: Download,
	beats: ReadonlyArray<BeatToMatch>,
): number | undefined => {
	const texts =
		download.written !== undefined
			? [nameKey(download.written.prompt)]
			: tailsOf(download.name?.stem ?? "").map(nameKey);
	const shared = (other: string) => {
		const key = nameKey(other);
		return Math.max(
			0,
			...texts.map((text) => {
				let n = 0;
				while (n < key.length && n < text.length && key[n] === text[n]) n += 1;
				return n;
			}),
		);
	};
	let best: { beat: number; length: number } | undefined;
	for (const beat of beats) {
		const length = Math.max(...[beat.prompt, ...beat.lines].map(shared));
		if (length >= 8 && (best === undefined || length > best.length))
			best = { beat: beat.beat, length };
	}
	return best?.beat;
};

/** Whether a picture `width`×`height` is 9:16 within the tolerance. */
export const isNineBySixteen = (width: number, height: number): boolean =>
	height > 0 && Math.abs(width / height / (9 / 16) - 1) <= MIDJOURNEY.ratioTolerance;
