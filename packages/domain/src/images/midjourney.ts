// Midjourney, as the user's own app: it has no API and its terms forbid automating it
// (docs/providers.md#midjourney), so shorts-studio only writes text to paste and reads the files
// the user downloaded. This holds its rules: the parameters a pasted line ends with, how its
// download names and the prompt it writes into a PNG read, and how a download finds its beat.
//
// Names and written prompts aren't documented by Midjourney; the shapes here are the ones
// community tools read (`<name>_<prompt>_<job uuid>_<0–3>.png`, a `Description` text chunk ending
// in `Job ID: <uuid>`). Matching tries the written prompt first and the name second, so either may
// change without losing the other.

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

/** What a download's name says, without its extension; undefined for a name with no job id. */
export const downloadNameOf = (base: string): DownloadName | undefined => {
	const groups = DOWNLOAD_NAME.exec(base)?.groups;
	if (groups === undefined) return undefined;
	const index = groups["index"];
	return {
		stem: groups["stem"] ?? "",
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

/** One beat's line in an export, and the beat's own prompt it was made from. */
export const ExportedBeat = Schema.Struct({
	beat: Schema.Int,
	prompt: Schema.String,
	/** The line to paste, without its parameters. */
	text: Schema.String,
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

// --- Matching a download to a beat ---------------------------------------------------------

/** What matching knows of a beat: its prompt now, its exported line, and older ones. */
export interface BeatToMatch {
	readonly beat: number;
	readonly prompt: string;
	/** Its line in the last export, without parameters; none when it wasn't exported. */
	readonly line?: string;
	/** Lines and prompts it had before, to tell a stale download from an unknown one. */
	readonly earlier: ReadonlyArray<string>;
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

/** The beats `prompt` matches, by the best rank that finds any: the whole line, then the prompt. */
const byWrittenPrompt = (
	prompt: string,
	beats: ReadonlyArray<BeatToMatch>,
): { readonly beats: ReadonlyArray<number>; readonly by: "line" | "prompt" } | undefined => {
	const text = promptKey(prompt);
	const byLine = beats.filter((b) => b.line !== undefined && promptKey(b.line) === text);
	if (byLine.length > 0) return { beats: byLine.map((b) => b.beat), by: "line" };
	const byPrompt = beats
		.map((b) => ({ beat: b.beat, key: promptKey(b.prompt) }))
		.filter(({ key }) => key.length >= MIDJOURNEY.minPromptToMatch && startsAtBoundary(text, key));
	if (byPrompt.length === 0) return undefined;
	// A beat whose prompt starts another's mustn't take its downloads: the longest wins.
	const longest = Math.max(...byPrompt.map(({ key }) => key.length));
	return {
		beats: byPrompt.filter(({ key }) => key.length === longest).map(({ beat }) => beat),
		by: "prompt",
	};
};

/** The stem, and what follows each of its `_`: one of them starts where the prompt does. */
const tailsOf = (stem: string): ReadonlyArray<string> => [
	stem,
	...[...stem.matchAll(/_/gu)].map((m) => stem.slice(m.index + 1)),
];

/**
 * The beats a name's stem fits. The display name before the prompt may hold `_` too, so every tail
 * that starts after a `_` is tried; Midjourney cuts long names, so a tail may stop short of the
 * text, or run on into the parameters.
 */
const byName = (stem: string, beats: ReadonlyArray<BeatToMatch>): ReadonlyArray<number> => {
	const tails = tailsOf(stem)
		.map(nameKey)
		.filter((tail) => tail.length >= MIDJOURNEY.minNameToMatch);
	// A name may run past the whole exported line, into its parameters, but past the beat's own
	// prompt only if that is how the line goes on: another post's longer prompt mustn't match.
	const fits = (text: string, whole: boolean) => {
		const key = nameKey(text);
		return (
			key.length >= MIDJOURNEY.minNameToMatch &&
			tails.some((tail) => key.startsWith(tail) || (whole && tail.startsWith(key)))
		);
	};
	return beats
		.filter((b) => fits(b.prompt, false) || (b.line !== undefined && fits(b.line, true)))
		.map((b) => b.beat);
};

/**
 * Whether a download's written prompt was made from beat prompt `prompt`, for a beat the user
 * named: the prompt starts it and ends at a sentence. No length floor, unlike matching among
 * beats, since the user already chose the beat.
 */
export const madeFromBeatPrompt = (written: string, prompt: string): boolean =>
	startsAtBoundary(promptKey(written), promptKey(prompt));

/** Which beat a download goes to: by the prompt written into it, else by its name. */
export const matchDownload = (download: Download, beats: ReadonlyArray<BeatToMatch>): Match => {
	const decide = (found: ReadonlyArray<number>, by: "line" | "prompt" | "name"): Match =>
		found.length === 1
			? { kind: "beat", beat: found[0] as number, by }
			: { kind: "ambiguous", beats: found };
	if (download.written !== undefined && download.written.prompt !== "") {
		const found = byWrittenPrompt(download.written.prompt, beats);
		if (found !== undefined) return decide(found.beats, found.by);
		const text = promptKey(download.written.prompt);
		const stale = beats.find((b) =>
			b.earlier.some((old) => {
				const key = promptKey(old);
				return (
					key === text || (key.length >= MIDJOURNEY.minPromptToMatch && startsAtBoundary(text, key))
				);
			}),
		);
		return stale === undefined ? { kind: "none" } : { kind: "stale", beat: stale.beat };
	}
	if (download.name !== undefined) {
		const found = byName(download.name.stem, beats);
		if (found.length > 0) return decide(found, "name");
	}
	return { kind: "none" };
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
		const length = Math.max(shared(beat.prompt), beat.line === undefined ? 0 : shared(beat.line));
		if (length >= 8 && (best === undefined || length > best.length))
			best = { beat: beat.beat, length };
	}
	return best?.beat;
};

/** Whether a picture `width`×`height` is 9:16 within the tolerance. */
export const isNineBySixteen = (width: number, height: number): boolean =>
	height > 0 && Math.abs(width / height / (9 / 16) - 1) <= MIDJOURNEY.ratioTolerance;
