// `image import`: put images made elsewhere on their beats. One file goes on the beat named
// (`--file F --beat N`); without `--beat`, files are matched to beats: a folder's, by default the
// Downloads folder, where Midjourney's downloads land among everything else. A Midjourney
// download is found by the prompt written into it, else by its name, and recorded as made by AI
// and billed by the user's own plan (see image-export.ts for the other half).
//
// Every copy loses its metadata (prompts, names, GPS) without being re-encoded. `image generate`
// leaves imported images alone unless the beat is rerolled. A beat whose request is paid for and
// not fetched is refused, and the import waits while `image generate` runs on the post.

import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { AttemptLine } from "@shorts-studio/domain/attempts";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { EXTENSION, stripMetadata } from "@shorts-studio/domain/images/image-bytes";
import {
	closestBeat,
	madeFromBeatPrompt,
	matchDownload,
	modelOf,
} from "@shorts-studio/domain/images/midjourney";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import { type Beat, currentReview, type Post } from "@shorts-studio/domain/post";
import { Effect, Result, Schema } from "effect";
import type { Context } from "../context.ts";
import { ensureDir, fileStep, hashBytes, hashOf, writeFileAtomic } from "../files.ts";
import {
	type AttemptToRecord,
	attemptFile,
	newAttemptId,
	readHistory,
	recordAttempts,
} from "../history.ts";
import { sentWorldOf, styleOf } from "../image-look.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { clipRequestHeld, refuseClipRequest } from "../manifest/clip-requests.ts";
import { defineOperation, p } from "../operation.ts";
import { listSlugs, postDir, readPost, refuseArchived, withImagesLock } from "../post-store.ts";
import { agentStep, userStep } from "../steps.ts";
import { usableWorld } from "../worlds.ts";
import { readExportRecord } from "./image-export.ts";
import {
	beatsToMatchOf,
	fitOf,
	type Inspected,
	inspectFile,
	jobKey,
	type KnownJob,
	knownJobsOf,
	type Listed,
	listFolder,
	midjourneyFields,
	newestFirst,
} from "./image-import-folder.ts";
import { fetchSavedFix } from "./image-requests.ts";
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

const SHARP = "upscale it in Midjourney (4K) before downloading, so motion stays sharp";
const NOT_STILL = "Use a still JPEG, PNG or WebP image.";

export const imageImport = defineOperation({
	name: "image_import",
	description:
		"Put images made elsewhere on their beats. With file and beat, that image on that beat. Without beat, finds this post's Midjourney downloads in a folder (from, by default the Downloads folder) by the prompt written into each, or its name, and puts each on its beat. Copies lose their metadata. An image should be 9:16 and at least 1344×2400 for the motion to stay sharp. image generate won't replace them unless a beat is rerolled. Never open, fetch or drive midjourney.com: the user makes and downloads the images.",
	params: {
		post: p.string("Post slug"),
		beat: p.optional(p.int("Beat index, for the one file given with file")),
		file: p.optional(p.string(`One JPEG, PNG or WebP image; ${RELATIVE_PATH}`)),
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
	perPost: ["beat", "file", "from"],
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
		if (input.file !== undefined && input.beat !== undefined) {
			return yield* importOne(ctx, input.post, input.file, input.beat);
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
		const folder = input.from === undefined ? ctx.paths.downloads : resolve(input.from);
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
					`Imported ${basename(i.from)} onto beat ${i.beat}${i.current ? "" : `, beside its image (attempt pick --post ${o.post} --attempt ${i.attempt})`}`,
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
) {
	const source = yield* inputFile(path, "Check the path and try again.");
	const inspected = inspectFile(source);
	const refused = inspected.problem ?? fitOf(inspected).refused;
	if (refused !== undefined)
		return yield* fail("usage", `${source} can't go on a beat: ${refused}.`, fixFor(inspected));
	// Read first outside the lock: a post that isn't there has no folder to lock.
	yield* refuseArchived(yield* readPost(ctx, slug), "image import");
	const warnings: Array<string> = [];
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
			const look = yield* lookOf(ctx, before, beat, inspected);
			const written = yield* recordAttempts(ctx, slug, "image import", [
				{ line: lineOf(ctx, copy, inspected, index, prompt, look, false), current: true },
			]);
			return { post: written, copy };
		}),
	);
	warnings.push(...fitWarnings([inspected]));
	return {
		post: slug,
		file: join(postDir(ctx, slug), done.copy.file),
		imported: [importedOf(ctx, slug, inspected, index, done.copy, true)],
		skipped: [],
		nearMisses: [],
		ignored: 0,
		downloading: 0,
		zips: 0,
		warnings,
		...(yield* nextOf(ctx, done.post)),
	};
});

/** A copy kept in the post's images folder, without its metadata. */
interface Copy {
	readonly id: string;
	readonly file: string;
	readonly hash: string;
	/** The original's hash, for telling an import made before copies were stripped. */
	readonly rawHash: string;
	readonly bytes: Uint8Array;
}

/** The file's bytes without their metadata, named for its beat and its own attempt. */
const strippedCopy = Effect.fnUntraced(function* (inspected: Inspected, index: number) {
	const raw = yield* fileStep(
		() => new Uint8Array(readFileSync(inspected.path)),
		`Check that ${inspected.path} is readable, then run it again.`,
	);
	const stripped = stripMetadata(raw);
	if (stripped === undefined || inspected.facts === undefined) {
		return yield* fail(
			"usage",
			`${inspected.path} can't go on a beat: it changed while it was being read.`,
			"Save it again, then run it again.",
		);
	}
	const id = newAttemptId();
	// Named by what it holds, so a PNG called .jpg is saved as .png, and by its own attempt, so the
	// image it replaces stays.
	return {
		id,
		file: attemptFile(index, id, EXTENSION[inspected.facts.format]),
		hash: hashBytes(stripped.bytes),
		rawHash: hashBytes(raw),
		bytes: stripped.bytes,
		removed: stripped.removed,
	};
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
	tried: boolean,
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
	file: copy.file,
	hash: copy.hash,
	inputHash: hashOf("imported", copy.hash),
	...(tried ? { tried: true } : {}),
});

/**
 * The look a Midjourney line was written with, as a generated image records it: the beat's world,
 * its style and the brand's, and its avoid list, so `world from` can take the look from it. A world
 * gone since is named without its style; the user's own image records none.
 */
const lookOf = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beat: Beat | undefined,
	inspected: Inspected,
) {
	if (inspected.jobId === undefined || beat === undefined) return {};
	const name = worldNameOf(post, beat);
	if (name === undefined) {
		const style = styleOf(ctx);
		return style === undefined ? {} : { style };
	}
	const usable = yield* Effect.result(usableWorld(ctx, name));
	if (Result.isFailure(usable)) return { world: name };
	const world = sentWorldOf(usable.success);
	const style = styleOf(ctx, world);
	return {
		world: name,
		...(style === undefined ? {} : { style }),
		...(world.avoid.length === 0 ? {} : { avoid: world.avoid }),
	};
});

const importedOf = (
	ctx: Context,
	slug: string,
	inspected: Inspected,
	beat: number,
	copy: Copy,
	current: boolean,
) => ({
	from: inspected.path,
	beat,
	attempt: copy.id,
	file: join(postDir(ctx, slug), copy.file),
	current,
	midjourney: inspected.jobId !== undefined,
});

/** One line each for stretched and small images, naming their files. */
const fitWarnings = (files: ReadonlyArray<Inspected>): ReadonlyArray<string> => {
	const names = (keep: (inspected: Inspected) => boolean) =>
		files.filter(keep).map((f) => basename(f.path));
	const stretched = names((f) => fitOf(f).stretched === true);
	const small = names((f) => fitOf(f).small === true);
	return [
		...(stretched.length === 0
			? []
			: [
					`Not 9:16, so the video will stretch it: ${stretched.join(", ")}. Crop it to 9:16 and import it again.`,
				]),
		...(small.length === 0
			? []
			: [
					`Smaller than 1344×2400, so motion will look soft: ${small.join(", ")}. Next time, ${SHARP}.`,
				]),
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
	const beats = beatsToMatchOf(post, record, yield* readHistory(ctx, slug));
	const fileGiven = folder === undefined;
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
				skipped.push({ file: path, reason: refused, fix: fixFor(inspected) });
			else ignored += 1;
			continue;
		}
		const match = matchDownload(downloadOf(inspected), beats);
		const byHand = (beat: number | string) =>
			`image import --post ${slug} --file "${path}" --beat ${beat}`;
		switch (match.kind) {
			case "beat":
				found.push({ inspected, beat: match.beat });
				break;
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
				// Only downloads since this post's export can be its own: without one, a Downloads
				// folder's older Midjourney files from other posts would all be listed.
				const recent =
					exportedAt !== undefined && !Number.isNaN(exportedAt) && inspected.modified >= exportedAt;
				if (fileGiven || (inspected.jobId !== undefined && recent)) {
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
		// One file named by the user that lands on no beat is a failure to say, not a count.
		if (fileGiven) {
			const skip = skipped[0];
			const miss = nearMisses[0];
			return yield* fail(
				"usage",
				skip === undefined
					? `${miss?.file ?? "The file"} matches none of ${slug}'s beats by its prompt or name.`
					: `${skip.file} wasn't put on a beat: ${skip.reason}.`,
				skip === undefined ? `Name its beat: ${miss?.command ?? ""}` : (skip.fix ?? NOT_STILL),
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
			...(yield* nextOf(ctx, post)),
		};
	}

	const warnings: Array<string> = [];
	const done = yield* withImagesLock(
		ctx,
		slug,
		"image import",
		putOnBeats(ctx, slug, found, skipped, warnings),
	);
	warnings.push(
		...fitWarnings(done.imported.map(({ inspected }) => inspected)),
		...staleAfter(done.post, done.imported),
	);
	const imported = done.imported.map(({ inspected, beat, copy, current }) =>
		importedOf(ctx, slug, inspected, beat, copy, current),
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
		...(yield* nextAfterImport(ctx, done.post, record !== undefined)),
	};
});

const downloadOf = (inspected: Inspected) => ({
	...(inspected.written === undefined ? {} : { written: inspected.written }),
	...(inspected.name === undefined ? {} : { name: inspected.name }),
});

/**
 * Under the post's images lock: each found file checked against the post as it is now and
 * against what was imported before, copied, and recorded in one update.
 */
const putOnBeats = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	found: ReadonlyArray<Found>,
	skipped: Array<typeof Skipped.Type>,
	warnings: Array<string>,
) {
	const post = yield* readPost(ctx, slug);
	const own = yield* readHistory(ctx, slug, { locked: true });
	const ownHashes = new Map(attemptsOf(own).map((a) => [a.hash, a.id] as const));
	// A job's image comes back as another file (saved as WebP once, PNG once): its id tells.
	const knownJobs = found.some(({ inspected }) => inspected.jobId !== undefined)
		? knownJobsOf([{ slug, lines: own }, ...(yield* otherHistories(ctx, slug))])
		: new Map<string, KnownJob>();
	const seen = new Set<string>();
	const kept: Array<{ inspected: Inspected; beat: number; copy: Copy; current: boolean }> = [];
	const byBeat = Map.groupBy(found, ({ beat }) => beat);
	for (const [index, files] of byBeat) {
		const beat = post.beats?.items.find((b) => b.index === index);
		const refusal =
			beat === undefined
				? { reason: `beat ${index} is gone`, fix: `See the beats: post show --post ${slug}` }
				: beatRefusal(ctx, post, beat);
		if (refusal !== undefined) {
			for (const { inspected } of files) skipped.push({ file: inspected.path, ...refusal });
			continue;
		}
		// A picked image, or one in a draft the user approved, is the user's choice: new ones wait beside it.
		const keepCurrent =
			beat?.image?.picked === true ||
			(beat?.image !== undefined && currentReview(post)?.decision === "approve");
		// Unless the beat keeps its image, the newest download becomes it; the rest wait beside it.
		let current = !keepCurrent;
		for (const { inspected } of [...files].sort((a, b) => newestFirst(a.inspected, b.inspected))) {
			const job =
				inspected.jobId === undefined ? undefined : jobKey(inspected.jobId, inspected.index);
			const elsewhere = job === undefined ? undefined : knownJobs.get(job);
			if (elsewhere !== undefined) {
				skipped.push({
					file: inspected.path,
					reason:
						elsewhere.post === slug
							? `it's already imported (attempt ${elsewhere.attempt})`
							: `it's already on ${elsewhere.post}${elsewhere.beat === undefined ? "" : ` beat ${elsewhere.beat}`}`,
					already: true,
				});
				continue;
			}
			const { removed, ...copy } = yield* strippedCopy(inspected, index);
			const before = ownHashes.get(copy.hash) ?? ownHashes.get(copy.rawHash);
			if (before !== undefined || seen.has(copy.hash)) {
				skipped.push({
					file: inspected.path,
					reason: `it's already imported${before === undefined ? "" : ` (attempt ${before})`}`,
					already: true,
				});
				continue;
			}
			seen.add(copy.hash);
			if (removed)
				warnings.push(
					`Took the metadata (prompt, names, place, camera) out of the copy of ${basename(inspected.path)}.`,
				);
			kept.push({ inspected, beat: index, copy, current });
			current = false;
		}
	}
	for (const { copy } of kept) yield* writeCopy(ctx, slug, copy);
	const attempts: ReadonlyArray<AttemptToRecord> = yield* Effect.forEach(
		kept,
		({ inspected, beat, copy, current }) =>
			lookOf(
				ctx,
				post,
				post.beats?.items.find((b) => b.index === beat),
				inspected,
			).pipe(
				Effect.map((look) => ({
					line: lineOf(ctx, copy, inspected, beat, promptOf(post, beat, inspected), look, !current),
					current,
				})),
			),
	);
	const written =
		attempts.length === 0 ? post : yield* recordAttempts(ctx, slug, "image import", attempts);
	return { post: written, imported: kept };
});

/** The beat's prompt a matched download was made from. */
const promptOf = (post: Post, index: number, inspected: Inspected): string | undefined =>
	inspected.jobId === undefined
		? undefined
		: post.beats?.items.find((b) => b.index === index)?.prompt;

/** Why a beat can't take an image now, as a skip's reason and fix; undefined when it can. */
const beatRefusal = (
	ctx: Context,
	post: Post,
	beat: Beat,
): { readonly reason: string; readonly fix: string } | undefined => {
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

/** After an import: the rest of the beats to make in Midjourney, or the post's own next step. */
const nextAfterImport = Effect.fn("image_import.next")(function* (
	ctx: Context,
	post: Post,
	exported: boolean,
) {
	const missing = (post.beats?.items ?? []).filter(
		(b) => b.image === undefined && b.clip === undefined && b.prompt !== undefined,
	);
	if (!exported || missing.length === 0) return yield* nextOf(ctx, post);
	const list = missing.map((b) => b.index).join(", ");
	return {
		next: `Beats ${list} still need a picture: make them in Midjourney (image export --post ${post.slug} --missing lists them), then image import --post ${post.slug} again.`,
		nextSteps: [
			userStep(undefined, "the user makes the rest in Midjourney and downloads them"),
			agentStep("image_export", { post: post.slug, missing: true }),
		],
	};
});
