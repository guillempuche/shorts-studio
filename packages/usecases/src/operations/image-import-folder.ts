// What `image import` knows of a file before anything is copied: whether it can show on a beat, and
// whether Midjourney made it. Also the folder route: reading a folder of downloads, often the
// user's Downloads with hundreds of unrelated files, and deciding which file goes on which beat.
// Only file names and headers are read here; the bytes of a file are read once it has a beat, or
// when its Midjourney job is already imported.

import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { needsCrop, shownPart } from "@shorts-studio/domain/images/crop";
import {
	type ByteSource,
	type ImageFacts,
	imageFactsOf,
	type Unreadable,
	XMP_DESCRIPTION,
	XMP_GUID,
	XMP_SOURCE_TYPE,
} from "@shorts-studio/domain/images/image-bytes";
import {
	type BeatToMatch,
	type DownloadName,
	downloadNameOf,
	type EarlierPrompt,
	type ExportRecord,
	JobId,
	madeFromBeatPrompt,
	type WrittenPrompt,
	writtenPromptOf,
} from "@shorts-studio/domain/images/midjourney";
import { fail, type ShortsError } from "@shorts-studio/kernel";
import type { Post } from "@shorts-studio/manifest";
import {
	type AttemptLine,
	attemptsOf,
	type HistoryLine,
	IMAGE_SIZE,
} from "@shorts-studio/manifest";
import { DateTime, Effect, Option, Order, Result, Schema } from "effect";

/** A file `image import` was given or found, as its name and headers say. */
export interface Inspected {
	readonly path: string;
	/** Why it can't show on a beat; then nothing else is known of it. */
	readonly problem?: string;
	/** An iPhone photo (HEIC), which goes on a beat only once it's made a JPEG. */
	readonly heic?: true;
	/** What a HEIC became: the JPEG to keep in its place, its metadata already gone. */
	readonly jpeg?: Uint8Array;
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
	/** When Midjourney made it, when its metadata says so in a form we read. */
	readonly made: Option.Option<DateTime.DateTime>;
}

const WHY: Readonly<Record<Unreadable, string>> = {
	heic: "it's a HEIC or AVIF photo, as iPhones take, which needs the beat it goes on",
	gif: "it's a GIF: a beat shows a still JPEG, PNG or WebP",
	video: "it's a video: a video goes on a beat with clip import",
	"cut-off": "it's cut off or damaged: save it again",
	unknown: "it isn't a JPEG, PNG or WebP image, whatever its name says",
};

const isJobId = Schema.is(JobId);

/**
 * The job id in a file's XMP. Photo software writes a GUID there too, so it counts only in a file
 * that says AI made it.
 */
const jobIdInXmp = (text: ReadonlyMap<string, string>): string | undefined => {
	const guid = text.get(XMP_GUID)?.toLowerCase();
	const madeByAi = text.get(XMP_SOURCE_TYPE)?.endsWith("/trainedAlgorithmicMedia") === true;
	return madeByAi && guid !== undefined && isJobId(guid) ? guid : undefined;
};

const RFC_1123 = /^[a-z]{3}, \d{1,2} [a-z]{3} \d{4} \d{2}:\d{2}:\d{2} (?:GMT|[+-]\d{4})$/iu;
const RFC_3339_OR_EXIF =
	/^(\d{4})[-:](\d{2})[-:](\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}:\d{2})?$/iu;

/**
 * The time in a `Creation Time`. Midjourney doesn't document its form: it was RFC 1123 in one V9
 * download of another user's image, 2026-12-28. RFC 3339, the other form PNG asks for, and EXIF's
 * `2026:12:14 09:00:00` are read too, in case others differ; one with no zone is taken as UTC. Only
 * these: `Date.parse` finds a date in any text that ends in a number.
 */
const madeAt = (text = ""): Option.Option<DateTime.DateTime> => {
	const written = text.trim();
	if (RFC_1123.test(written)) return DateTime.make(written);
	const [, year, month, day, time, zone = "Z"] = RFC_3339_OR_EXIF.exec(written) ?? [];
	return year === undefined
		? Option.none()
		: DateTime.make(`${year}-${month}-${day}T${time}${zone}`);
};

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
		return {
			path,
			problem: "it can't be read: check it's still there and readable",
			modified: 0,
			made: Option.none(),
		};
	}
	try {
		const facts = imageFactsOf(fileSource(fd, size));
		const name = downloadNameOf(basename(path, extname(path)));
		if (Result.isFailure(facts)) {
			return {
				path,
				problem: WHY[facts.failure],
				...(facts.failure === "heic" ? { heic: true } : {}),
				modified,
				made: Option.none(),
				...(name && { name }),
			};
		}
		const text = facts.success.text;
		const description = text.get("Description") ?? text.get(XMP_DESCRIPTION);
		const written = description === undefined ? undefined : writtenPromptOf(description);
		const jobId = written?.jobId ?? jobIdInXmp(text) ?? name?.jobId;
		return {
			path,
			facts: facts.success,
			modified,
			made: madeAt(text.get("Creation Time")),
			...(written === undefined ? {} : { written }),
			...(name && { name }),
			...(jobId === undefined ? {} : { jobId }),
			...(name?.index === undefined ? {} : { index: name.index }),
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
	/** Not 9:16: the draft crops it. */
	readonly cropped?: boolean;
	/** The part that shows is smaller than images are made: motion will be soft. */
	readonly small?: boolean;
}

export const fitOf = (inspected: Inspected): Fit => {
	const facts = inspected.facts;
	if (facts === undefined) return {};
	const cropped = needsCrop(facts);
	if (cropped && inspected.jobId !== undefined) {
		return {
			refused: `it's ${facts.width}×${facts.height}, not 9:16: make it in Midjourney with --ar 9:16`,
		};
	}
	const shown = cropped ? shownPart(facts) : facts;
	return {
		...(cropped ? { cropped: true } : {}),
		...(shown.width < IMAGE_SIZE.width || shown.height < IMAGE_SIZE.height ? { small: true } : {}),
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
 * Each beat that can take an image, as matching knows it: its prompt, the lines exported from it,
 * and every prompt it had before, from the export, its attempts and its approval.
 */
export const beatsToMatchOf = (
	post: Post,
	record: ExportRecord | undefined,
	lines: ReadonlyArray<HistoryLine>,
): ReadonlyArray<BeatToMatch> => {
	const attempts = attemptsOf(lines);
	const approved = post.script?.approvedPrompts ?? [];
	const exported = [...(record?.beats ?? []), ...(record?.earlier ?? [])];
	// A download put on a beat by hand records the whole line it was made from, which may be another
	// beat's, with words added in Midjourney. The prompt behind that line is what compares with the
	// beats' prompts: the longest that starts it, since one prompt may start another. The beat's own
	// lines count only whole: cut to a shorter prompt of its own, an old download would look current.
	const promptBehind = ({ prompt = "", jobId }: AttemptLine, beat: number): string =>
		exported
			.filter(
				(line) =>
					line.text === prompt ||
					(jobId !== undefined && line.beat !== beat && madeFromBeatPrompt(prompt, line.prompt)),
			)
			.toSorted((a, b) => b.prompt.length - a.prompt.length)[0]?.prompt ?? prompt;
	return (post.beats?.items ?? []).flatMap((beat, i): ReadonlyArray<BeatToMatch> => {
		if (beat.prompt === undefined) return [];
		const ownLines = exported.filter((line) => line.beat === beat.index);
		const earlier: ReadonlyArray<EarlierPrompt> = [
			...ownLines.map(({ prompt, text }) => ({ prompt, line: text })),
			...attempts
				.filter((attempt) => attempt.job === "image" && attempt.beat === beat.index)
				.map((attempt) => ({ prompt: promptBehind(attempt, beat.index) }))
				.filter(({ prompt }) => prompt !== ""),
			...(approved[i] ? [{ prompt: approved[i] }] : []),
		];
		return [
			{
				beat: beat.index,
				prompt: beat.prompt,
				lines: ownLines.filter((line) => line.prompt === beat.prompt).map((line) => line.text),
				earlier: earlier.filter(({ prompt }) => prompt !== beat.prompt),
			},
		];
	});
};

/** Where an image already is: its post, beat and attempt. */
export interface KnownImport {
	readonly post: string;
	readonly beat: number | undefined;
	readonly attempt: string;
}

/** What posts already hold, by what tells an image again. */
export interface KnownImports {
	/** By Midjourney job and image index, for a file that names both. */
	readonly byImage: ReadonlyMap<string, KnownImport>;
	/** By the bytes kept: this post's images, and other posts' Midjourney ones. */
	readonly byHash: ReadonlyMap<string, KnownImport>;
	/** The Midjourney jobs some image came from. */
	readonly jobs: ReadonlySet<string>;
}

/** A post's history, as `knownImportsOf` reads it. */
export interface PostHistory {
	readonly slug: string;
	readonly lines: ReadonlyArray<HistoryLine>;
}

/** What `own`, this post's history, and `others` hold; an image in both is this post's. */
export const knownImportsOf = (
	own: PostHistory,
	others: ReadonlyArray<PostHistory>,
): KnownImports => {
	const byImage = new Map<string, KnownImport>();
	const byHash = new Map<string, KnownImport>();
	const jobs = new Set<string>();
	// This post's come last, so they replace the others'.
	for (const { slug, lines } of [...others, own]) {
		for (const attempt of attemptsOf(lines)) {
			// The user's own image on another post may go on this one too, so it isn't known here.
			if (slug !== own.slug && attempt.jobId === undefined) continue;
			const known = { post: slug, beat: attempt.beat, attempt: attempt.id };
			byHash.set(attempt.hash, known);
			if (attempt.jobId === undefined) continue;
			jobs.add(attempt.jobId);
			const image = imageKey(attempt);
			if (image !== undefined) byImage.set(image, known);
		}
	}
	return { byImage, byHash, jobs };
};

/** A job's image, when both are known: a renamed file says its job but not which image it is. */
const imageKey = (image: {
	readonly jobId?: string | undefined;
	readonly index?: number | undefined;
}): string | undefined =>
	image.jobId === undefined || image.index === undefined
		? undefined
		: `${image.jobId}/${image.index}`;

/** Whether two files are one Midjourney image, such as its PNG and its WebP. */
export const isSameImage = (a: Inspected, b: Inspected): boolean =>
	imageKey(a) !== undefined && imageKey(a) === imageKey(b);

/** The import that has `inspected`'s job and image; undefined when its name doesn't say which. */
export const knownImage = (known: KnownImports, inspected: Inspected): KnownImport | undefined => {
	const image = imageKey(inspected);
	return image === undefined ? undefined : known.byImage.get(image);
};

/**
 * A beat's downloads newest first: by when Midjourney made them, then which of the job's images,
 * then when they were saved, which unzipping or syncing may have reset. A file with no readable
 * date comes last: `Option.makeOrder` puts None below every date.
 */
export const newestFirst: Order.Order<Inspected> = Order.flip(
	Order.combineAll([
		Order.mapInput(Option.makeOrder(DateTime.Order), (file: Inspected) => file.made),
		Order.mapInput(Order.Number, (file: Inspected) => file.index ?? -1),
		Order.mapInput(Order.Number, (file: Inspected) => file.modified),
	]),
);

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
