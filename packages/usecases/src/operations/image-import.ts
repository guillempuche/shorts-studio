// `image import`: put images made elsewhere on their beats. One file goes on the beat named
// (`--file F --beat N`); without `--beat`, files are matched to beats: a folder's, by default the
// Downloads folder, where Midjourney's downloads land among everything else. A Midjourney
// download is found by the prompt written into it, else by its name, and recorded as made by AI
// and billed by the user's own plan (see image-export.ts for the other half).
//
// Every copy loses its metadata (prompts, names, GPS) without being re-encoded, except an iPhone's
// HEIC, which becomes a JPEG. A photo that isn't 9:16 gets a focus, where the draft crops it, and
// the answer says what that leaves out (image-crop.ts moves it). `image generate`
// leaves imported images alone unless the beat is rerolled. A beat whose request is paid for and
// not fetched is refused, and the import waits while `image generate` runs on the post.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { leftOutBy } from "@shorts-studio/domain/images/crop";
import { EXTENSION, stripMetadata } from "@shorts-studio/domain/images/image-bytes";
import {
	closestBeat,
	type ExportRecord,
	exportedLineOf,
	madeFromBeatPrompt,
	matchDownload,
	modelOf,
} from "@shorts-studio/domain/images/midjourney";
import {
	agentStep,
	ClipTools,
	ensureDir,
	fail,
	fileStep,
	fullPath,
	hashBytes,
	hashOf,
	inputFile,
	type NextStep,
	RELATIVE_PATH,
	type ShortsError,
	typed,
	userStep,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import type { AttemptHistory, AttemptLine, Context } from "@shorts-studio/manifest";
import {
	type AttemptToRecord,
	attemptFile,
	type Beat,
	CENTRE,
	clipRequestHeld,
	currentReview,
	defineOperation,
	Focus,
	isScriptApproved,
	listSlugs,
	newAttemptId,
	type Post,
	p,
	postDir,
	readHistory,
	readPost,
	recordAttempts,
	refuseArchived,
	refuseClipRequest,
	usableWorld,
	withImagesLock,
	worldNameOf,
} from "@shorts-studio/manifest";
import { Array as Arr, Effect, Result, Schema } from "effect";
import { headOf, imageFormatOf } from "../image-format.ts";
import { lookRecordOf, sentWorldOf } from "../image-look.ts";
import {
	croppedNote,
	FOCUS_WORDS,
	focusOf,
	LeftOutField,
	moveCropStep,
} from "../images/photo-crop.ts";
import { canExport, readExportRecord } from "./image-export.ts";
import {
	beatsToMatchOf,
	fitOf,
	type Inspected,
	inspectFile,
	isSameImage,
	type KnownImport,
	type KnownImports,
	knownImage,
	knownImportsOf,
	type Listed,
	listFolder,
	midjourneyFields,
	newestFirst,
	type PostHistory,
} from "./image-import-folder.ts";
import { fetchSavedFix, fetchSavedSteps } from "./image-requests.ts";
import { NextFields, nextOf } from "./post.ts";

const Imported = Schema.Struct({
	/** The file as it was found. */
	from: Schema.String,
	beat: Schema.Int,
	attempt: Schema.String,
	/** Where the copy is kept. */
	file: Schema.String,
	/** It is the beat's image now; otherwise it waits beside it for `attempt pick`. */
	current: Schema.Boolean,
	/** Midjourney made it. */
	midjourney: Schema.Boolean,
	/** For a picture that isn't 9:16: where the draft crops it, and what doesn't show, in percent. */
	crop: Schema.optionalKey(Schema.Struct({ focus: Focus, leftOut: LeftOutField })),
});

const Skipped = Schema.Struct({
	file: Schema.String,
	reason: Schema.String,
	fix: Schema.optionalKey(Schema.String),
	/** It is already an attempt: skipping it is the import's job done, not a problem. */
	already: Schema.optionalKey(Schema.Literal(true)),
});

const NearMiss = Schema.Struct({
	file: Schema.String,
	/** The beat it most likely belongs to, when one is close. */
	beat: Schema.optionalKey(Schema.Int),
	/** The command that puts it on a beat by hand. */
	command: Schema.String,
});

/** What to do about a file that can't go on a beat: save another kind, or make it again. */
const fixFor = (inspected: Inspected): string =>
	inspected.problem === undefined
		? "Make it again in Midjourney with --ar 9:16, then import it."
		: NOT_STILL;

const NOT_STILL = "Use a still JPEG, PNG, WebP or HEIC image.";

/** The longest side of the JPEG made of a HEIC: even a panorama cropped to 9:16 stays sharp. */
const HEIC_LONG_SIDE = 8192;

export const imageImport = defineOperation({
	name: "image_import",
	description:
		"Put images made elsewhere on their beats. With file and beat, that image on that beat. Without beat, finds this post's Midjourney downloads in a folder (from, by default the Downloads folder) by the prompt written into each, or its name, and puts each on its beat. Copies lose their metadata. A photo of any shape fills the 9:16 frame in its own shape: what doesn't fit is left out, around focus, and the answer says how much (image crop moves it). At least 1344×2400 of it should show for the motion to stay sharp. image generate won't replace them unless a beat is rerolled. Never open, fetch or drive midjourney.com: the user makes and downloads the images.",
	params: {
		post: p.string("Post slug"),
		beat: p.optional(p.int("Beat index, for the one file given with file")),
		file: p.optional(p.string(`One JPEG, PNG, WebP or iPhone HEIC image; ${RELATIVE_PATH}`)),
		focus: p.optional(
			p.string(
				`With file and beat: where a photo that isn't 9:16 is cropped, as x,y fractions of it (default 0.5,0.5): ${FOCUS_WORDS}`,
			),
		),
		from: p.optional(
			p.string(
				`A folder of downloads to find this post's in; ${RELATIVE_PATH}. Default: the Downloads folder`,
			),
		),
	},
	output: Schema.Struct({
		post: Schema.String,
		/** The copy kept, when exactly one image came in. */
		file: Schema.optionalKey(Schema.String),
		/** The folder read, when files were matched to beats. */
		folder: Schema.optionalKey(Schema.String),
		imported: Schema.Array(Imported),
		skipped: Schema.Array(Skipped),
		nearMisses: Schema.Array(NearMiss),
		/** Files that aren't this post's downloads, counted and never opened or listed. */
		ignored: Schema.Int,
		/** Downloads the browser is still saving. */
		downloading: Schema.Int,
		/** ZIP files, such as Midjourney's bulk download, which must be unzipped first. */
		zips: Schema.Int,
		warnings: Schema.Array(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	// Each one-file call keeps the image as a new attempt, so calling it twice records two.
	perPost: ["beat", "file", "from", "focus"],
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: false },
	run: Effect.fn("image_import")(function* (input, ctx) {
		if (input.beat !== undefined && input.file === undefined) {
			return yield* fail(
				"usage",
				"--beat names the beat for one file.",
				`Give the file too: image import --post ${input.post} --file <path> --beat ${input.beat}`,
			);
		}
		if (input.file !== undefined && input.from !== undefined) {
			return yield* fail(
				"usage",
				"Give one file with --file, or a folder with --from, not both.",
				`image import --post ${input.post} --from <folder>`,
			);
		}
		if (input.focus !== undefined && input.beat === undefined) {
			return yield* fail(
				"usage",
				"--focus crops one picture, so it needs the picture's file and beat.",
				`Give them too: image import --post ${input.post} --file <path> --beat <n> --focus ${input.focus}`,
			);
		}
		if (input.file !== undefined && input.beat !== undefined) {
			const focus = input.focus === undefined ? undefined : yield* focusOf(input.focus);
			return yield* importOne(ctx, input.post, input.file, input.beat, focus);
		}
		if (input.file !== undefined) {
			const file = yield* inputFile(input.file, "Check the path and try again.");
			return yield* importMatched(
				ctx,
				input.post,
				{ images: [file], downloading: 0, zips: 0, ignored: 0 },
				undefined,
			);
		}
		const folder = input.from === undefined ? ctx.paths.downloads : fullPath(input.from);
		return yield* importMatched(
			ctx,
			input.post,
			yield* listFolder(folder, input.from !== undefined),
			folder,
		);
	}),
	render: (o) =>
		[
			...o.imported.map(
				(i) =>
					`Imported ${basename(i.from)} onto beat ${i.beat}${i.current ? "" : `, beside its image (${typed(`attempt pick --post ${o.post} --attempt ${i.attempt}`)})`}`,
			),
			...(o.imported.length === 0 && o.skipped.length === 0 ? ["Nothing imported."] : []),
			...o.skipped.map(
				(s) =>
					`Skipped ${basename(s.file)}: ${s.reason}${s.fix === undefined ? "" : `\n  → ${s.fix}`}`,
			),
			...o.nearMisses.map(
				(m) =>
					`Not matched: ${basename(m.file)}${m.beat === undefined ? "" : ` (closest: beat ${m.beat})`}\n  → ${m.command}`,
			),
			...(o.folder === undefined
				? []
				: [
						`Read ${o.folder}${o.ignored === 0 ? "" : `; ${o.ignored} other files left alone`}${o.downloading === 0 ? "" : `; ${o.downloading} still downloading`}${o.zips === 0 ? "" : `; ${o.zips} ZIP ${o.zips === 1 ? "file" : "files"}: unzip Midjourney's download first`}`,
					]),
			...o.warnings,
			`Next: ${o.next}`,
		].join("\n"),
});

/** The one image `file` on beat `index`: what `image import --file --beat` always did. */
const importOne = Effect.fn("image_import.one")(function* (
	ctx: Context,
	slug: string,
	path: string,
	index: number,
	askedFocus: Focus | undefined,
) {
	const source = yield* inputFile(path, "Check the path and try again.");
	const inspected = yield* inspectPhoto(source);
	const refused = inspected.problem ?? fitOf(inspected).refused;
	if (refused !== undefined)
		return yield* fail("usage", `${source} can't go on a beat: ${refused}.`, fixFor(inspected));
	// Read first outside the lock: a post that isn't there has no folder to lock.
	yield* refuseArchived(yield* readPost(ctx, slug), "image import");
	const warnings: Array<string> = [];
	const focus = focusFor(inspected, askedFocus);
	if (askedFocus !== undefined && focus === undefined)
		warnings.push(
			`${basename(source)} is 9:16 already, so all of it shows and --focus changes nothing.`,
		);
	const record = readExportRecord(ctx, slug);
	const done = yield* withImagesLock(
		ctx,
		slug,
		"image import",
		Effect.gen(function* () {
			const before = yield* readPost(ctx, slug);
			const beat = (before.beats?.items ?? []).find((b) => b.index === index);
			if (beat === undefined) {
				return yield* fail(
					"usage",
					`No beat ${index} in ${slug}.`,
					`See them with: post show --post ${slug}`,
				);
			}
			// An AI clip paid for is made from the image the beat shows now.
			yield* refuseClipRequest(slug, beat, "image import");
			// The saved request's image is paid for: replacing it now would lose it.
			if (beat.pending !== undefined) {
				const fetch = fetchSavedFix(ctx, before, [beat]);
				return yield* fail(
					"conflict",
					`Beat ${index} has a request already paid for and not fetched yet, so nothing was imported.`,
					`Run ${fetch.cli} first: it ${fetch.what}. Then import yours.`,
				);
			}
			// The user named the beat: a download made from another prompt only warns.
			const prompt = madeFromPrompt(inspected, beat, warnings);
			const copy = yield* keepCopy(ctx, slug, inspected, index, warnings);
			const look = yield* lookOf(ctx, before, beat, inspected, record);
			const written = yield* recordAttempts(ctx, slug, "image import", [
				{
					line: lineOf(ctx, copy, inspected, index, prompt, look, { focus, tried: false }),
					current: true,
				},
			]);
			return { post: written, copy };
		}),
	);
	const imported = importedOf(ctx, slug, inspected, index, done.copy, { focus, current: true });
	warnings.push(...cropNotes(slug, [imported]), ...fitWarnings([inspected]));
	return {
		post: slug,
		file: imported.file,
		imported: [imported],
		skipped: [],
		nearMisses: [],
		ignored: 0,
		downloading: 0,
		zips: 0,
		warnings,
		...withCropSteps(
			slug,
			[imported],
			yield* nextAfterImport(ctx, done.post, record !== undefined),
		),
	};
});

/**
 * What `path` is, ready to go on a beat: an iPhone photo is made an upright JPEG first, without its
 * metadata, in a folder of its own that is gone again when this returns.
 */
const inspectPhoto = Effect.fn("image_import.inspect")(function* (path: string) {
	const head = yield* fileStep(
		() => headOf(path),
		`Check that ${path} is readable, then run it again.`,
	);
	if (imageFormatOf(head) !== ".heic") return inspectFile(path);
	const tools = yield* ClipTools;
	return yield* Effect.acquireUseRelease(
		fileStep(
			() => mkdtempSync(join(tmpdir(), "shorts-photo-")),
			`Check that ${tmpdir()} can be written.`,
		),
		(dir) =>
			Effect.gen(function* () {
				const made = join(dir, "photo.jpg");
				yield* tools.photo(path, made, HEIC_LONG_SIDE);
				const jpeg = yield* fileStep(
					() => new Uint8Array(readFileSync(made)),
					`Check that ${dir} can be read.`,
				);
				const inspected: Inspected = { ...inspectFile(made), path, jpeg };
				return inspected;
			}),
		(dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
	);
});

/** Where the draft crops a picture, the centre unless asked; undefined when it's 9:16. */
const focusFor = (inspected: Inspected, asked?: Focus): Focus | undefined =>
	fitOf(inspected).cropped === true ? (asked ?? CENTRE) : undefined;

/** A copy kept in the post's images folder, without its metadata. */
interface Copy {
	readonly id: string;
	readonly file: string;
	readonly hash: string;
	/** The original's hash, for telling an import made before copies were stripped. */
	readonly rawHash: string;
	readonly bytes: Uint8Array;
}

/** The file's bytes without their metadata, and their hash before and after. */
const strippedBytes = Effect.fnUntraced(function* (inspected: Inspected) {
	const raw =
		inspected.jpeg ??
		(yield* fileStep(
			() => new Uint8Array(readFileSync(inspected.path)),
			`Check that ${inspected.path} is readable, then run it again.`,
		));
	const stripped = stripMetadata(raw);
	if (stripped === undefined || inspected.facts === undefined) {
		return yield* fail(
			"usage",
			`${inspected.path} can't go on a beat: it changed while it was being read.`,
			"Save it again, then run it again.",
		);
	}
	return {
		hash: hashBytes(stripped.bytes),
		rawHash: hashBytes(raw),
		bytes: stripped.bytes,
		// A HEIC lost its metadata when it was made a JPEG.
		removed: stripped.removed || inspected.jpeg !== undefined,
		format: inspected.facts.format,
	};
});

/** The file's bytes without their metadata, named for its beat and its own attempt. */
const strippedCopy = Effect.fnUntraced(function* (inspected: Inspected, index: number) {
	const { format, ...stripped } = yield* strippedBytes(inspected);
	const id = newAttemptId();
	// Named by what it holds, so a PNG called .jpg is saved as .png, and by its own attempt, so the
	// image it replaces stays.
	return { id, file: attemptFile(index, id, EXTENSION[format]), ...stripped };
});

/** Writes the copy into the post's images folder. */
const keepCopy = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	inspected: Inspected,
	index: number,
	warnings: Array<string>,
): Effect.fn.Return<Copy, ShortsError> {
	const { removed, ...copy } = yield* strippedCopy(inspected, index);
	yield* writeCopy(ctx, slug, copy);
	if (removed)
		warnings.push(
			`Took the metadata (prompt, names, place, camera) out of the copy of ${basename(inspected.path)}.`,
		);
	return copy;
});

const writeCopy = Effect.fnUntraced(function* (ctx: Context, slug: string, copy: Copy) {
	const dir = postDir(ctx, slug);
	yield* ensureDir(join(dir, "images"));
	yield* writeFileAtomic(join(dir, copy.file), copy.bytes);
});

/**
 * The prompt a Midjourney download was made from, as its attempt records it: the beat's own when
 * the written prompt matches it, else the written one, with a warning.
 */
const madeFromPrompt = (
	inspected: Inspected,
	beat: Beat,
	warnings: Array<string>,
): string | undefined => {
	if (inspected.jobId === undefined) return undefined;
	const written = inspected.written;
	if (written === undefined || beat.prompt === undefined) return beat.prompt;
	if (madeFromBeatPrompt(written.prompt, beat.prompt)) return beat.prompt;
	warnings.push(
		`${basename(inspected.path)} was made from another prompt than beat ${beat.index}'s; it's on the beat as you asked.`,
	);
	return written.prompt;
};

const lineOf = (
	ctx: Context,
	copy: Copy,
	inspected: Inspected,
	beat: number,
	prompt: string | undefined,
	look: Partial<Pick<AttemptLine, "world" | "style" | "avoid">>,
	{ focus, tried }: { readonly focus: Focus | undefined; readonly tried: boolean },
): AttemptLine => ({
	type: "attempt",
	id: copy.id,
	at: ctx.now().toISOString(),
	job: "image",
	beat,
	source: "imported",
	provider: "import",
	model: "none",
	...midjourneyFields(inspected, modelOf(inspected.written)),
	// A plan's images have no price each; an import of the user's own costs nothing.
	...(inspected.jobId === undefined ? { usd: 0 } : {}),
	...(prompt === undefined ? {} : { prompt }),
	...look,
	...(focus === undefined ? {} : { focus }),
	file: copy.file,
	hash: copy.hash,
	inputHash: hashOf("imported", copy.hash),
	...(tried ? { tried: true } : {}),
});

/**
 * The look a Midjourney line was written with, as a generated image records it: the world, its
 * style and the brand's, and its avoid list, so `world from` can take the look from it. `record`
 * holds it for each exported line; without one there, it's the beat's look now. A world gone since
 * is named without its style; the user's own image records none.
 */
const lookOf = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beat: Beat,
	inspected: Inspected,
	record: ExportRecord | undefined,
) {
	if (inspected.jobId === undefined) return {};
	const exported =
		record === undefined ? undefined : exportedLineOf(record, beat.index, inspected.written)?.look;
	if (exported !== undefined) return exported;

	const name = worldNameOf(post, beat);
	if (name === undefined) return lookRecordOf(ctx);
	const usable = yield* Effect.result(usableWorld(ctx, name));
	return Result.isFailure(usable)
		? { world: name }
		: lookRecordOf(ctx, sentWorldOf(usable.success));
});

const importedOf = (
	ctx: Context,
	slug: string,
	inspected: Inspected,
	beat: number,
	copy: Copy,
	{ focus, current }: { readonly focus: Focus | undefined; readonly current: boolean },
): typeof Imported.Type => ({
	from: inspected.path,
	beat,
	attempt: copy.id,
	file: join(postDir(ctx, slug), copy.file),
	current,
	midjourney: inspected.jobId !== undefined,
	...(focus === undefined || inspected.facts === undefined
		? {}
		: { crop: { focus, leftOut: leftOutBy(inspected.facts, focus) } }),
});

/** What to tell the user of each picture the draft crops. */
const cropNotes = (
	slug: string,
	imported: ReadonlyArray<typeof Imported.Type>,
): ReadonlyArray<string> =>
	imported.flatMap(({ from, beat, crop }) =>
		crop === undefined ? [] : [croppedNote(slug, beat, basename(from), crop.leftOut)],
	);

/** `next` with the calls that move the crops, after the steps that take the post on. */
const withCropSteps = <N extends { readonly nextSteps: ReadonlyArray<NextStep> }>(
	slug: string,
	imported: ReadonlyArray<typeof Imported.Type>,
	next: N,
) => ({
	...next,
	nextSteps: [
		...next.nextSteps,
		...imported
			.filter(({ crop, current }) => crop !== undefined && current)
			.map(({ beat }) => moveCropStep(slug, beat)),
	],
});

/** What makes a small picture sharper next time: one line for the user's own, one for Midjourney's. */
const fitWarnings = (files: ReadonlyArray<Inspected>): ReadonlyArray<string> => {
	const small = files.filter((file) => fitOf(file).small === true);
	const line = (some: ReadonlyArray<Inspected>, fix: string) =>
		some.length === 0
			? []
			: [
					`Less than 1344×2400 of it shows, so motion will look soft: ${some.map((file) => basename(file.path)).join(", ")}. ${fix}`,
				];
	const own = small.filter((file) => file.jobId === undefined);
	const midjourney = small.filter((file) => file.jobId !== undefined);
	return [
		...line(own, "If the user has a larger copy, such as the original photo, import that instead."),
		...line(
			midjourney,
			"Next time, upscale it in Midjourney (4K) before downloading, so motion stays sharp.",
		),
	];
};

// --- Matching files to beats ----------------------------------------------------------------

/** A file that found its beat, waiting for the lock. */
interface Found {
	readonly inspected: Inspected;
	readonly beat: number;
}

/**
 * The images `listed` matched to `slug`'s beats and put on them, all in one update under the
 * post's images lock. `folder` is undefined for one file given without a beat.
 */
const importMatched = Effect.fn("image_import.matched")(function* (
	ctx: Context,
	slug: string,
	listed: Listed,
	folder: string | undefined,
) {
	const post = yield* readPost(ctx, slug);
	yield* refuseArchived(post, "image import");
	const record = readExportRecord(ctx, slug);
	const own = { slug, lines: yield* readHistory(ctx, slug) };
	const beats = beatsToMatchOf(post, record, own.lines);
	const knownHere = knownImportsOf(own, []);
	const fileGiven = folder === undefined;
	// Read once, and only when a download needs it: a folder may hold none. A file the user names for
	// this post is wanted here, whatever other post has it.
	const otherPosts = fileGiven
		? Effect.succeed([])
		: yield* Effect.cached(otherHistories(ctx, slug));
	const knownAnywhere = yield* Effect.cached(
		Effect.map(otherPosts, (others) => knownImportsOf(own, others)),
	);
	const exportedAt = record === undefined ? undefined : Date.parse(record.at);

	const found: Array<Found> = [];
	const skipped: Array<typeof Skipped.Type> = [];
	const nearMisses: Array<typeof NearMiss.Type> = [];
	let ignored = listed.ignored;
	for (const path of listed.images) {
		const inspected = inspectFile(path);
		const looksMidjourney = inspected.jobId !== undefined || inspected.name !== undefined;
		const refused = inspected.problem ?? fitOf(inspected).refused;
		if (refused !== undefined) {
			// A broken photo among the user's downloads isn't the import's business.
			if (fileGiven || looksMidjourney)
				skipped.push({
					file: path,
					reason: refused,
					// Only Midjourney's pictures are matched to beats, and none is a HEIC.
					fix: inspected.heic
						? `Name its beat: image import --post ${slug} --file "${path}" --beat <n>`
						: fixFor(inspected),
				});
			else ignored += 1;
			continue;
		}
		const match = matchDownload(downloadOf(inspected), beats);
		if (match.kind === "beat") {
			found.push({ inspected, beat: match.beat });
			continue;
		}
		// Only downloads since this post's export can be its own: without one, a Downloads folder's
		// older Midjourney files from other posts would all be listed.
		const recent =
			exportedAt !== undefined && !Number.isNaN(exportedAt) && inspected.modified >= exportedAt;
		const worthListing =
			match.kind !== "none" || fileGiven || (inspected.jobId !== undefined && recent);
		// Imported once, a file needs nothing more, whatever its beat's prompt says since. One that
		// would only be counted is looked up in this post alone, so other posts' files never fill the list.
		if (inspected.jobId !== undefined) {
			const known = worthListing ? yield* knownAnywhere : knownHere;
			const already = yield* importedBefore(known, inspected);
			if (already !== undefined) {
				skipped.push(skippedAsKnown(slug, path, already));
				continue;
			}
		}
		const byHand = (beat: number | string) =>
			`image import --post ${slug} --file "${path}" --beat ${beat}`;
		switch (match.kind) {
			case "ambiguous":
				skipped.push({
					file: path,
					reason: `it fits beats ${match.beats.join(" and ")}, which start alike`,
					fix: byHand(`<${match.beats.join(" or ")}>`),
				});
				break;
			case "stale":
				skipped.push({
					file: path,
					reason: `it was made from an earlier prompt of beat ${match.beat}`,
					fix: `To use it anyway: ${byHand(match.beat)}`,
				});
				break;
			case "none": {
				if (worthListing) {
					const beat = closestBeat(downloadOf(inspected), beats);
					nearMisses.push({
						file: path,
						...(beat === undefined ? {} : { beat }),
						command: byHand(beat ?? "<n>"),
					});
				} else ignored += 1;
			}
		}
	}

	if (found.length === 0) {
		if (skipped.length === 0 && nearMisses.length === 0) {
			return yield* nothingMatched(slug, listed, folder);
		}
		// One file named by the user that lands on no beat is a failure to say, not a count; one that
		// is imported already is done.
		if (fileGiven && skipped[0]?.already !== true) {
			const skip = skipped[0];
			const miss = nearMisses[0];
			return yield* fail(
				"usage",
				skip === undefined
					? `${miss?.file ?? "The file"} matches none of ${slug}'s beats by its prompt or name.`
					: `${skip.file} wasn't put on a beat: ${skip.reason}.`,
				skip === undefined ? `Name its beat: ${miss?.command ?? ""}` : (skip.fix ?? NOT_STILL),
				// A picture that only lacks a beat goes in with the same call and one more argument.
				skip === undefined || inspectFile(skip.file).heic === true
					? [
							agentStep("image_import", {
								post: slug,
								file: skip?.file ?? miss?.file ?? "",
								beat: miss?.beat ?? "<n>",
							}),
						]
					: undefined,
			);
		}
		return {
			post: slug,
			...(folder === undefined ? {} : { folder }),
			imported: [],
			skipped,
			nearMisses,
			ignored,
			downloading: listed.downloading,
			zips: listed.zips,
			warnings: [],
			...(yield* nextAfterImport(ctx, post, record !== undefined)),
		};
	}

	const warnings: Array<string> = [];
	const done = yield* withImagesLock(
		ctx,
		slug,
		"image import",
		putOnBeats(ctx, slug, found, { record, otherPosts, skipped, warnings }),
	);
	const imported = done.imported.map(({ inspected, beat, copy, current, line }) =>
		importedOf(ctx, slug, inspected, beat, copy, { focus: line.focus, current }),
	);
	warnings.push(
		...cropNotes(slug, imported),
		...fitWarnings(done.imported.map(({ inspected }) => inspected)),
		...staleAfter(done.post, done.imported),
	);
	return {
		post: slug,
		...(imported.length === 1 ? { file: imported[0]?.file ?? "" } : {}),
		...(folder === undefined ? {} : { folder }),
		imported,
		skipped,
		nearMisses,
		ignored,
		downloading: listed.downloading,
		zips: listed.zips,
		warnings,
		...withCropSteps(slug, imported, yield* nextAfterImport(ctx, done.post, record !== undefined)),
	};
});

const downloadOf = (inspected: Inspected) => ({
	...(inspected.written === undefined ? {} : { written: inspected.written }),
	...(inspected.name === undefined ? {} : { name: inspected.name }),
});

/**
 * Where `inspected`, a Midjourney download, was imported before: by its job and image, else by its
 * bytes, read only when some image of its job was.
 */
const importedBefore = Effect.fnUntraced(function* (known: KnownImports, inspected: Inspected) {
	const sameImage = knownImage(known, inspected);
	if (sameImage !== undefined) return sameImage;
	if (inspected.jobId === undefined || !known.jobs.has(inspected.jobId)) return undefined;
	// A file that can't be read isn't known, which mustn't stop the import of the others.
	return yield* strippedBytes(inspected).pipe(
		Effect.map(({ hash, rawHash }) => known.byHash.get(hash) ?? known.byHash.get(rawHash)),
		Effect.orElseSucceed(() => undefined),
	);
});

/** A file skipped because `known` has it, or because it came twice in this run. */
const skippedAsKnown = (
	slug: string,
	file: string,
	known: KnownImport | undefined,
): typeof Skipped.Type => ({
	file,
	reason:
		known === undefined
			? "it's already imported"
			: known.post === slug
				? `it's already imported (attempt ${known.attempt})`
				: `it's already on ${known.post}${known.beat === undefined ? "" : ` beat ${known.beat}`}`,
	already: true,
});

/** What matching hands to `putOnBeats`, which adds to `skipped` and `warnings`. */
interface MatchedRun {
	readonly record: ExportRecord | undefined;
	readonly otherPosts: Effect.Effect<ReadonlyArray<PostHistory>, ShortsError, AttemptHistory>;
	readonly skipped: Array<typeof Skipped.Type>;
	readonly warnings: Array<string>;
}

/** A file copied for its beat, and the attempt to record for it. */
interface Kept extends AttemptToRecord {
	readonly inspected: Inspected;
	readonly beat: number;
	readonly copy: Copy;
}

/**
 * Under the post's images lock: each found file checked against the post as it is now and
 * against what was imported before, copied, and recorded in one update.
 */
const putOnBeats = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	found: ReadonlyArray<Found>,
	{ record, otherPosts, skipped, warnings }: MatchedRun,
) {
	const post = yield* readPost(ctx, slug);
	const own = { slug, lines: yield* readHistory(ctx, slug, { locked: true }) };
	const known = knownImportsOf(
		own,
		found.some(({ inspected }) => inspected.jobId !== undefined) ? yield* otherPosts : [],
	);
	const kept: Array<Kept> = [];
	const byBeat = Map.groupBy(found, ({ beat }) => beat);
	for (const [index, files] of byBeat) {
		const beat = post.beats?.items.find((b) => b.index === index);
		const skipAll = (why: Refusal) => {
			for (const { inspected } of files) skipped.push({ file: inspected.path, ...why });
		};
		if (beat === undefined) {
			skipAll({
				reason: `beat ${index} is gone`,
				fix: `See the beats: post show --post ${slug}`,
			});
			continue;
		}
		const refusal = beatRefusal(ctx, post, beat);
		if (refusal !== undefined) {
			skipAll(refusal);
			continue;
		}
		// A picked image, or one in a draft the user approved, is the user's choice: new ones wait beside it.
		const keepCurrent =
			beat.image?.picked === true ||
			(beat.image !== undefined && currentReview(post)?.decision === "approve");
		// Unless the beat keeps its image, the newest download becomes it; the rest wait beside it.
		let current = !keepCurrent;
		for (const { inspected } of Arr.sortWith(files, (file) => file.inspected, newestFirst)) {
			// A job's image comes back as another file (saved as WebP once, PNG once): its name tells.
			const sameImage = knownImage(known, inspected);
			if (sameImage !== undefined) {
				skipped.push(skippedAsKnown(slug, inspected.path, sameImage));
				continue;
			}
			const { removed, ...copy } = yield* strippedCopy(inspected, index);
			const sameBytes = known.byHash.get(copy.hash) ?? known.byHash.get(copy.rawHash);
			const twice = kept.some(
				(other) => other.copy.hash === copy.hash || isSameImage(other.inspected, inspected),
			);
			if (sameBytes !== undefined || twice) {
				skipped.push(skippedAsKnown(slug, inspected.path, sameBytes));
				continue;
			}
			if (removed)
				warnings.push(
					`Took the metadata (prompt, names, place, camera) out of the copy of ${basename(inspected.path)}.`,
				);
			// Only a Midjourney download was made from the beat's prompt.
			const prompt = inspected.jobId === undefined ? undefined : beat.prompt;
			const look = yield* lookOf(ctx, post, beat, inspected, record);
			const line = lineOf(ctx, copy, inspected, index, prompt, look, {
				focus: focusFor(inspected),
				tried: !current,
			});
			kept.push({ inspected, beat: index, copy, line, current });
			current = false;
		}
	}
	for (const { copy } of kept) yield* writeCopy(ctx, slug, copy);
	const written = kept.length === 0 ? post : yield* recordAttempts(ctx, slug, "image import", kept);
	return { post: written, imported: kept };
});

/** A skip's reason and fix. */
interface Refusal {
	readonly reason: string;
	readonly fix: string;
}

/** Why a beat can't take an image now; undefined when it can. */
const beatRefusal = (ctx: Context, post: Post, beat: Beat): Refusal | undefined => {
	if (beat.pending !== undefined) {
		const fetch = fetchSavedFix(ctx, post, [beat]);
		return {
			reason: `beat ${beat.index} has a request already paid for and not fetched yet`,
			fix: `Run ${fetch.cli} first: it ${fetch.what}. Then import again.`,
		};
	}
	if (beat.clipRequest !== undefined) {
		const held = clipRequestHeld(post.slug, beat, "image import");
		return { reason: `beat ${beat.index} has an AI clip being made from its image`, fix: held.fix };
	}
	return undefined;
};

/** Every other post's history, for finding a download already imported there (a fork's). */
const otherHistories = Effect.fnUntraced(function* (ctx: Context, slug: string) {
	// Only the slugs: a post whose post.json doesn't read still has a history to check.
	const slugs = yield* listSlugs(ctx);
	return yield* Effect.forEach(
		slugs.filter((other) => other !== slug),
		(other) =>
			readHistory(ctx, other).pipe(
				Effect.map((lines) => ({ slug: other, lines })),
				// A post whose history can't be read only can't tell its duplicates.
				Effect.orElseSucceed(() => ({ slug: other, lines: [] })),
			),
	);
});

/** Later beats that carry on from a beat that just got a new image, and were made by a provider. */
const staleAfter = (
	post: Post,
	imported: ReadonlyArray<{ readonly beat: number; readonly current: boolean }>,
): ReadonlyArray<string> => {
	const changed = new Set(imported.filter((i) => i.current).map((i) => i.beat));
	return (post.beats?.items ?? [])
		.filter(
			(beat) =>
				beat.continues === true &&
				changed.has(beat.index - 1) &&
				!changed.has(beat.index) &&
				beat.image?.source === "generated",
		)
		.map(
			(beat) =>
				`Beat ${beat.index} carries on from beat ${beat.index - 1}, which has a new image, so it's out of date: make it in Midjourney too, or with image generate.`,
		);
};

/** When nothing in the folder is this post's: what was read, and what may explain it. */
const nothingMatched = (slug: string, listed: Listed, folder: string | undefined) =>
	Effect.fail(
		fail(
			"usage",
			folder === undefined
				? `${listed.images[0] ?? "The file"} isn't one of ${slug}'s Midjourney downloads that its prompt or name could tell.`
				: `None of the ${listed.images.length} images in ${folder} is one of ${slug}'s Midjourney downloads.`,
			[
				...(listed.zips > 0 ? ["Unzip Midjourney's download first."] : []),
				...(listed.downloading > 0
					? [`${listed.downloading} still downloading: wait for them.`]
					: []),
				folder === undefined
					? `Name its beat: image import --post ${slug} --file <path> --beat <n>`
					: `Save them with Midjourney's download button, or name each one's beat: image import --post ${slug} --file <path> --beat <n>. Elsewhere: --from <folder>.`,
			].join(" "),
		),
	);

/**
 * After an import on an exported post: fetch what's already paid for, then make the rest in
 * Midjourney, where the post's own next step would offer to pay for them. That own step is given
 * only when no beat is left, or when the user's approval or an AI clip being made comes first.
 */
const nextAfterImport = Effect.fn("image_import.next")(function* (
	ctx: Context,
	post: Post,
	exported: boolean,
) {
	const beats = post.beats?.items ?? [];
	const missing = beats.filter((beat) => beat.image === undefined && canExport(beat));
	const clipWaiting = beats.some((beat) => beat.clipRequest !== undefined);
	if (!exported || missing.length === 0 || clipWaiting || !isScriptApproved(post))
		return yield* nextOf(ctx, post);
	const fetches = fetchSavedSteps(ctx, post, beats);
	const list = missing.map((beat) => beat.index).join(", ");
	const [need, them] =
		missing.length === 1
			? [`Beat ${list} still needs`, "it"]
			: [`Beats ${list} still need`, "them"];
	return {
		next: [
			...fetches.map(({ cli, note }) => `${cli} (${note}).`),
			`${need} a picture: make ${them} in Midjourney (image export --post ${post.slug} --missing lists ${them}), then image import --post ${post.slug} again.`,
		].join(" "),
		nextSteps: [
			...fetches,
			userStep(undefined, "the user makes the rest in Midjourney and downloads them"),
			agentStep("image_export", { post: post.slug, missing: true }),
		],
	};
});
