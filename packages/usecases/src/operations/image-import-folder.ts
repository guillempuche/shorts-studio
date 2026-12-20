// What `image import` knows of a file before anything is copied: whether it can show on a beat, and
// whether Midjourney made it. Also the folder route: reading a folder of downloads, often the
// user's Downloads with hundreds of unrelated files, and deciding which file goes on which beat.
// Only file names and headers are read here; the bytes of a file are read once it has a beat.

import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { type AttemptLine, attemptsOf, type HistoryLine } from "@shorts-studio/domain/attempts";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import {
	type ByteSource,
	type ImageFacts,
	imageFactsOf,
	type Unreadable,
	XMP_DESCRIPTION,
	XMP_GUID,
} from "@shorts-studio/domain/images/image-bytes";
import {
	type BeatToMatch,
	type DownloadName,
	downloadNameOf,
	type ExportRecord,
	isNineBySixteen,
	JobId,
	type WrittenPrompt,
	writtenPromptOf,
} from "@shorts-studio/domain/images/midjourney";
import { IMAGE_SIZE } from "@shorts-studio/domain/manifest/image-size";
import type { Post } from "@shorts-studio/domain/post";
import { Effect, Result, Schema } from "effect";

/** A file `image import` was given or found, as its name and headers say. */
export interface Inspected {
	readonly path: string;
	/** Why it can't show on a beat; then nothing else is known of it. */
	readonly problem?: string;
	readonly facts?: ImageFacts;
	/** The prompt Midjourney wrote into it. */
	readonly written?: WrittenPrompt;
	/** What its name says, when it reads like a Midjourney download's. */
	readonly name?: DownloadName;
	/** The Midjourney job it came from, by its metadata or its name: then it is Midjourney's. */
	readonly jobId?: string;
	/** Which of the job's images, when its name says. */
	readonly index?: number;
	/** When it was saved, for telling the newest of a beat's downloads. */
	readonly modified: number;
	/** When Midjourney made it, as its metadata says. */
	readonly made?: string;
}

const WHY: Readonly<Record<Unreadable, string>> = {
	heic: "it's a HEIC or AVIF picture: export it as JPEG or PNG",
	gif: "it's a GIF: a beat shows a still JPEG, PNG or WebP",
	video: "it's a video: a video goes on a beat with clip import",
	"cut-off": "it's cut off or damaged: save it again",
	unknown: "it isn't a JPEG, PNG or WebP image, whatever its name says",
};

const isJobId = Schema.is(JobId);

/** Reads only what is asked for, from an open file. */
const fileSource = (fd: number, size: number): ByteSource => ({
	read: (offset, length) => {
		const wanted = Math.max(0, Math.min(length, size - offset));
		const bytes = new Uint8Array(wanted);
		const got = wanted === 0 ? 0 : readSync(fd, bytes, 0, wanted, offset);
		return bytes.subarray(0, got);
	},
});

/** What `path`'s name and headers say; a file that can't be opened reads as a problem. */
export const inspectFile = (path: string): Inspected => {
	let fd: number | undefined;
	let size = 0;
	let modified = 0;
	try {
		fd = openSync(path, "r");
		const stat = fstatSync(fd);
		size = stat.size;
		modified = stat.mtimeMs;
	} catch {
		// Gone since the listing, or not ours to read: the parser's own bugs aren't caught here.
		if (fd !== undefined) closeSync(fd);
		return { path, problem: "it can't be read: check it's still there and readable", modified: 0 };
	}
	try {
		const facts = imageFactsOf(fileSource(fd, size));
		const name = downloadNameOf(basename(path, extname(path)));
		if (Result.isFailure(facts)) {
			return { path, problem: WHY[facts.failure], modified, ...(name && { name }) };
		}
		const text = facts.success.text;
		const description = text.get("Description") ?? text.get(XMP_DESCRIPTION);
		const written = description === undefined ? undefined : writtenPromptOf(description);
		const guid = text.get(XMP_GUID)?.toLowerCase();
		const jobId =
			written?.jobId ?? (guid !== undefined && isJobId(guid) ? guid : undefined) ?? name?.jobId;
		const made = text.get("Creation Time");
		return {
			path,
			facts: facts.success,
			modified,
			...(written === undefined ? {} : { written }),
			...(name && { name }),
			...(jobId === undefined ? {} : { jobId }),
			...(name?.index === undefined ? {} : { index: name.index }),
			...(made === undefined ? {} : { made }),
			...(facts.success.animated
				? { problem: "it's animated: only a still picture can show on a beat" }
				: {}),
		};
	} finally {
		closeSync(fd);
	}
};

/** What a file's size and shape say about showing it on a beat. */
export interface Fit {
	/** Midjourney's, and not 9:16: it was made with another `--ar`. */
	readonly refused?: string;
	/** Not 9:16: the renderer will stretch it. */
	readonly stretched?: boolean;
	/** Smaller than images are made: motion will be soft. */
	readonly small?: boolean;
}

export const fitOf = (inspected: Inspected): Fit => {
	const facts = inspected.facts;
	if (facts === undefined) return {};
	const nineBySixteen = isNineBySixteen(facts.width, facts.height);
	if (!nineBySixteen && inspected.jobId !== undefined) {
		return {
			refused: `it's ${facts.width}×${facts.height}, not 9:16: make it in Midjourney with --ar 9:16`,
		};
	}
	return {
		...(nineBySixteen ? {} : { stretched: true }),
		...(facts.width < IMAGE_SIZE.width || facts.height < IMAGE_SIZE.height ? { small: true } : {}),
	};
};

// --- A folder of downloads -----------------------------------------------------------------

const IMAGE_NAME = /\.(?:png|webp|jpe?g)$/iu;
const DOWNLOADING = /\.(?:crdownload|part|download)$/iu;

export interface Listed {
	readonly images: ReadonlyArray<string>;
	/** Downloads the browser is still saving. */
	readonly downloading: number;
	/** ZIP files: Midjourney's bulk download must be unzipped first. */
	readonly zips: number;
	/** Everything else, never opened. */
	readonly ignored: number;
}

/** The files at the top of `dir`, sorted by what they may be; nothing is opened. */
export const listFolder = (dir: string, fromFlag: boolean): Effect.Effect<Listed, ShortsError> =>
	Effect.try({
		try: () => {
			const images: Array<string> = [];
			let downloading = 0;
			let zips = 0;
			let ignored = 0;
			for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
				a.name.localeCompare(b.name),
			)) {
				// Safari saves into a `.download` folder until it's done.
				if (DOWNLOADING.test(entry.name)) downloading += 1;
				else if (!entry.isFile()) ignored += 1;
				else if (IMAGE_NAME.test(entry.name)) images.push(join(dir, entry.name));
				else if (/\.zip$/iu.test(entry.name)) zips += 1;
				else ignored += 1;
			}
			return { images, downloading, zips, ignored };
		},
		catch: (error) => folderError(dir, fromFlag, error),
	});

/** Why a folder can't be read, with the fix for each reason; macOS asks before an app reads Downloads. */
const folderError = (dir: string, fromFlag: boolean, error: unknown): ShortsError => {
	const code = (error as NodeJS.ErrnoException | undefined)?.code;
	const elsewhere = fromFlag
		? "Check the path and try again."
		: "Pass the folder they're in with --from <folder>.";
	if (code === "ENOENT") return fail("usage", `There's no folder ${dir}.`, elsewhere);
	if (code === "ENOTDIR")
		return fail(
			"usage",
			`${dir} is a file, not a folder.`,
			"Pass one file with --file <path> --beat <n>, or a folder with --from.",
		);
	if (code === "EPERM" || code === "EACCES") {
		return fail(
			"usage",
			`The system won't let shorts-studio read ${dir}.`,
			process.platform === "darwin"
				? `Allow the app that runs it (your terminal, or the one that started the MCP server) in System Settings › Privacy & Security › Files and Folders, or pass another folder with --from.`
				: `Check ${dir}'s permissions, or pass another folder with --from.`,
		);
	}
	return fail("failed", `${dir} can't be read.`, elsewhere);
};

/** When a file was saved, or 0 when it can't be told. */
export const modifiedOf = (path: string): number => {
	try {
		return statSync(path).mtimeMs;
	} catch {
		return 0;
	}
};

// --- Which beat each download goes to ------------------------------------------------------

/**
 * Each beat that can take an image, as matching knows it: its prompt, its last exported line,
 * and every line and prompt it had before, from the export, its attempts and its approval.
 */
export const beatsToMatchOf = (
	post: Post,
	record: ExportRecord | undefined,
	lines: ReadonlyArray<HistoryLine>,
): ReadonlyArray<BeatToMatch> => {
	const attempts = attemptsOf(lines);
	const approved = post.script?.approvedPrompts ?? [];
	return (post.beats?.items ?? []).flatMap((beat, i): ReadonlyArray<BeatToMatch> => {
		if (beat.prompt === undefined) return [];
		const exported = record?.beats.find((last) => last.beat === beat.index);
		// A line exported from a prompt the beat no longer has is an earlier one.
		const line = exported?.prompt === beat.prompt ? exported?.text : undefined;
		const earlier = [
			...(exported === undefined || line !== undefined ? [] : [exported.text, exported.prompt]),
			...(record?.earlier ?? [])
				.filter((old) => old.beat === beat.index)
				.flatMap((old) => [old.text, old.prompt]),
			...attempts
				.filter((attempt) => attempt.job === "image" && attempt.beat === beat.index)
				.flatMap((attempt) => (attempt.prompt === undefined ? [] : [attempt.prompt])),
			...(approved[i] === undefined || approved[i] === "" ? [] : [approved[i] as string]),
		].filter((old, at, all) => old !== beat.prompt && all.indexOf(old) === at);
		return [
			{ beat: beat.index, prompt: beat.prompt, ...(line === undefined ? {} : { line }), earlier },
		];
	});
};

/** Where an attempt from the same Midjourney job and image already is: its post and beat. */
export interface KnownJob {
	readonly post: string;
	readonly beat: number | undefined;
	readonly attempt: string;
}

/** `jobId/index` of every Midjourney attempt in `histories`, by post. */
export const knownJobsOf = (
	histories: ReadonlyArray<{ readonly slug: string; readonly lines: ReadonlyArray<HistoryLine> }>,
): ReadonlyMap<string, KnownJob> => {
	const known = new Map<string, KnownJob>();
	for (const { slug, lines } of histories) {
		for (const attempt of attemptsOf(lines)) {
			if (attempt.jobId === undefined) continue;
			known.set(jobKey(attempt.jobId, attempt.index), {
				post: slug,
				beat: attempt.beat,
				attempt: attempt.id,
			});
		}
	}
	return known;
};

export const jobKey = (jobId: string, index: number | undefined): string =>
	`${jobId}/${index ?? "?"}`;

/**
 * Orders a beat's downloads newest first: by when Midjourney made them, then which of the job's
 * images, then when they were saved, which unzipping or syncing may have reset.
 */
export const newestFirst = (a: Inspected, b: Inspected): number =>
	(b.made ?? "").localeCompare(a.made ?? "") ||
	(b.index ?? -1) - (a.index ?? -1) ||
	b.modified - a.modified;

/** The Midjourney fields an attempt line records for a download, by either route. */
export const midjourneyFields = (inspected: Inspected, model: string): Partial<AttemptLine> =>
	inspected.jobId === undefined
		? {}
		: {
				provider: "midjourney",
				model,
				origin: "ai",
				billed: "subscription",
				jobId: inspected.jobId,
				...(inspected.index === undefined ? {} : { index: inspected.index }),
			};
