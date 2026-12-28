// `image export --for midjourney`: a line per beat for the user to paste into Midjourney's own
// app, and the pictures to upload with it, copied under short names into the post's
// `midjourney/` folder. Midjourney has no API and its terms forbid automating it, so this only
// writes text and files; `image import` brings the downloads back.
//
// It follows the approved script, as `image generate` does: the user's time and plan are spent
// on these lines too. It records what it exported in `midjourney/export.json`, so a download made
// from a line since changed reads as stale rather than unknown.

import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
	type CopiedPicture,
	type ExportedBeat,
	ExportRecord,
	MIDJOURNEY,
	nameKey,
	nextRecord,
} from "@shorts-studio/domain/images/midjourney";
import type { Reference } from "@shorts-studio/domain/manifest/characters";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import {
	type Beat,
	changesSinceApproval,
	isScriptApproved,
	type Post,
	referencesIn,
} from "@shorts-studio/domain/post";
import {
	agentStep,
	beatsOfPost,
	ensureDir,
	fail,
	fileStep,
	hashBytes,
	typed,
	userStep,
	writeFileAtomic,
	writeJsonFile,
} from "@shorts-studio/kernel";
import { Effect, Exit, Result, Schema } from "effect";
import { pictureFile, traitsByName } from "../characters.ts";
import type { Context } from "../context.ts";
import {
	type MidjourneyLine,
	midjourneyLineOf,
	type SentWorld,
	sentWorldOf,
} from "../image-look.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost, refuseArchived } from "../post-store.ts";
import { usableWorld } from "../worlds.ts";
import { NextFields } from "./post.ts";

/** The folder in a post an export writes into, and import reads its record from. */
export const exportFolder = (ctx: Context, slug: string): string =>
	join(postDir(ctx, slug), "midjourney");

/** Where an export keeps its record: which line, look and pictures each beat got. */
export const exportRecordFile = (ctx: Context, slug: string): string =>
	join(exportFolder(ctx, slug), "export.json");

/** What the post last exported, or undefined when it never did or the record can't be read. */
export const readExportRecord = (ctx: Context, slug: string): ExportRecord | undefined => {
	const file = exportRecordFile(ctx, slug);
	if (!existsSync(file)) return undefined;
	// A record the user edited by hand only loses stale detection: the next export rewrites it.
	return Result.getOrUndefined(
		Schema.decodeUnknownResult(Schema.fromJsonString(ExportRecord))(readFileSync(file, "utf8")),
	);
};

/**
 * Beat `beat`'s Midjourney line, its world read once per run through `worlds`: what the export
 * writes and the review page copies.
 */
export const midjourneyLineFor = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beat: Beat,
	worlds: Map<string, SentWorld> = new Map(),
) {
	const worldName = worldNameOf(post, beat);
	if (worldName !== undefined && !worlds.has(worldName)) {
		worlds.set(worldName, sentWorldOf(yield* usableWorld(ctx, worldName)));
	}
	const world = worldName === undefined ? undefined : worlds.get(worldName);
	const traits = yield* traitsByName(ctx, beat.characters ?? []);
	return midjourneyLineOf(ctx, beat.prompt ?? "", world, traits);
});

/** Whether a beat can get a Midjourney line: not a clip, nothing paid for waiting, a prompt. */
export const canExport = (beat: Beat): boolean => skipReason(beat, false) === undefined;

/** At most this many pictures go with a line: the most Midjourney's character slots take. */
const MAX_CHARACTER_PICTURES = 4;

const BILLING = "Midjourney bills your own plan, outside shorts-studio's spending caps.";
const PUBLIC =
	"Without Stealth mode (Pro or Mega plans), what you make in Midjourney is public there. If you have it, set midjourney.stealth to true in config.json.";
const SHARP =
	"For sharp motion, upscale the picture you keep (4K) before downloading it; Midjourney's plain 9:16 is smaller than shorts-studio's 1344×2400.";
const DOWNLOAD =
	"Save each one with Midjourney's download button, so the file keeps its prompt and image import finds its beat.";

const Attach = Schema.Struct({
	/** Where this beat's pictures were copied to. */
	folder: Schema.optionalKey(Schema.String),
	/** For Midjourney's character references: its characters' approved pictures, at most 4. */
	characters: Schema.Array(Schema.String),
	/** For Midjourney's style references: its world's pictures. */
	styles: Schema.Array(Schema.String),
	/** The beat it carries on from: drag that beat's chosen picture into the prompt bar. */
	continueFrom: Schema.optionalKey(Schema.Int),
	/** Its characters' photos will be public on Midjourney unless the user has Stealth mode. */
	publicPeople: Schema.optionalKey(Schema.Array(Schema.String)),
});

const ExportedLine = Schema.Struct({
	beat: Schema.Int,
	/** The beat's first words, to tell lines apart. */
	words: Schema.String,
	line: Schema.String,
	attach: Attach,
});

const Skipped = Schema.Struct({ beat: Schema.Int, reason: Schema.String });

/** Why a beat gets no line, or undefined when it gets one. */
const skipReason = (beat: Beat, missing: boolean): string | undefined => {
	if (beat.clip !== undefined) return "it shows a clip";
	if (beat.clipRequest !== undefined) return "an AI clip is being made for it";
	if (beat.pending !== undefined)
		return "its image is paid for and not fetched yet: image generate fetches it";
	if (beat.prompt === undefined) return "it has no prompt";
	if (missing && beat.image !== undefined) return "it has an image already";
	return undefined;
};

/** The first words of a beat, cut on a word near `length` characters. */
const firstWords = (text: string, length = 60): string => {
	const flat = text.replace(/\s+/gu, " ").trim();
	if (flat.length <= length) return flat;
	const cut = flat.slice(0, length);
	return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), length / 2))}…`;
};

/**
 * The character pictures to upload, at most 4, taken in turn from each character so a beat with
 * two people shows both; then the world's.
 */
const picturesToUpload = (
	references: ReadonlyArray<Reference>,
): { readonly characters: ReadonlyArray<Reference>; readonly styles: ReadonlyArray<Reference> } => {
	const byCharacter = new Map<string, Array<Reference>>();
	for (const reference of references) {
		if (!("character" in reference)) continue;
		byCharacter.set(reference.character, [
			...(byCharacter.get(reference.character) ?? []),
			reference,
		]);
	}
	const characters: Array<Reference> = [];
	for (let round = 0; characters.length < MAX_CHARACTER_PICTURES; round++) {
		const taken = [...byCharacter.values()].flatMap((pictures) => pictures.slice(round, round + 1));
		if (taken.length === 0) break;
		characters.push(...taken.slice(0, MAX_CHARACTER_PICTURES - characters.length));
	}
	return { characters, styles: references.filter((reference) => "world" in reference) };
};

/** Beats whose lines start alike: a download saved without its prompt can't tell them apart. */
const alikeBeats = (lines: ReadonlyArray<{ readonly beat: number; readonly text: string }>) => {
	// About what a download's name keeps of a prompt after the display name and job id.
	const start = (text: string) => nameKey(text).slice(0, 40);
	const groups = new Map<string, Array<number>>();
	for (const { beat, text } of lines)
		groups.set(start(text), [...(groups.get(start(text)) ?? []), beat]);
	return [...groups.values()].filter((beats) => beats.length > 1);
};

export const imageExport = defineOperation({
	name: "image_export",
	description:
		"Lines to paste into Midjourney's own app, one per beat of an approved script, with the pictures to upload copied into the post's midjourney/ folder; image import brings the downloads back. Never open, fetch or drive midjourney.com in any way, even when asked: the user does that part. Midjourney bills the user's own plan, outside the spending caps.",
	params: {
		post: p.string("Post slug"),
		for: p.optional(p.literals(["midjourney"], "The app the lines are for (default midjourney)")),
		beat: p.optional(p.string("Only these beats, comma-separated, e.g. 0,3")),
		missing: p.boolean("Only beats that have no image yet"),
	},
	output: Schema.Struct({
		folder: Schema.String,
		lines: Schema.Array(ExportedLine),
		skipped: Schema.Array(Skipped),
		/** That Midjourney bills the user's own plan, and when what they make is public. */
		notes: Schema.Array(Schema.String),
		warnings: Schema.Array(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["beat", "missing"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("image_export")(function* (input, ctx) {
		const post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "image export");
		yield* refuseUnapproved(post);
		const all = post.beats?.items ?? [];
		const chosen =
			input.beat === undefined
				? undefined
				: new Set(
						yield* beatsOfPost(
							input.beat,
							post.slug,
							all.map((b) => b.index),
						),
					);
		const beats = all.filter((beat) => chosen === undefined || chosen.has(beat.index));

		const folder = exportFolder(ctx, post.slug);
		const stealth = ctx.config.midjourney?.stealth === true;
		const worlds = new Map<string, SentWorld>();
		const lines: Array<typeof ExportedLine.Type> = [];
		const planned: Array<PlannedLine> = [];
		const skipped: Array<typeof Skipped.Type> = [];
		const warnings: Array<string> = [];
		for (const beat of beats) {
			const reason = skipReason(beat, input.missing);
			if (reason !== undefined) {
				skipped.push({ beat: beat.index, reason });
				continue;
			}
			const prompt = beat.prompt ?? "";
			const worldName = worldNameOf(post, beat);
			const made = yield* midjourneyLineFor(ctx, post, beat, worlds);
			if (made.line.length > MIDJOURNEY.maxLineLength) {
				skipped.push({
					beat: beat.index,
					reason: `its line is ${made.line.length} characters, over Midjourney's ${MIDJOURNEY.maxLineLength}: shorten the prompt`,
				});
				continue;
			}
			if (made.cleaned)
				warnings.push(
					`Beat ${beat.index}: "--" or "::" was taken out of its words, since Midjourney reads them as settings.`,
				);
			// Every picture is found before any is copied, so a missing one stops the export early.
			const pictures = yield* picturesOf(ctx, post, beat, worldName);
			planned.push({ beat, prompt, made, pictures });
		}

		const notes = [
			BILLING,
			...(stealth ? [] : [PUBLIC]),
			...(planned.length === 0 ? [] : [SHARP, DOWNLOAD]),
		];
		const lastRecord = readExportRecord(ctx, post.slug);
		const lastCopies = (index: number): ReadonlyArray<CopiedPicture> =>
			lastRecord?.beats.find((last) => last.beat === index)?.pictures ?? [];
		const exported: Array<ExportedBeat> = [];
		const write = Effect.gen(function* () {
			for (const { beat, prompt, made, pictures } of planned) {
				const dir = beatFolder(folder, beat.index);
				const place = (picture: PictureToCopy) =>
					placePicture(dir, picture, lastCopies(beat.index));
				const characters = yield* Effect.forEach(pictures.characters, place);
				const styles = yield* Effect.forEach(pictures.styles, place);
				const people = [...new Set(pictures.characters.map(({ who }) => who))];
				const continueFrom =
					beat.continues === true ? all.find((b) => b.index === beat.index - 1)?.index : undefined;
				lines.push({
					beat: beat.index,
					words: firstWords(beat.text),
					line: made.line,
					attach: {
						...(characters.length + styles.length === 0 ? {} : { folder: dir }),
						characters: characters.map(({ file }) => file),
						styles: styles.map(({ file }) => file),
						...(continueFrom === undefined ? {} : { continueFrom }),
						...(stealth || people.length === 0 ? {} : { publicPeople: people }),
					},
				});
				exported.push({
					beat: beat.index,
					prompt,
					text: made.text,
					look: made.look,
					pictures: [...characters, ...styles],
				});
			}
			if (lines.length === 0) return;

			yield* ensureDir(folder);
			yield* replaceText(join(folder, "prompts.txt"), `${textOf(lines, notes)}\n`);
			const record = nextRecord(lastRecord, exported, ctx.now().toISOString());
			yield* writeJsonFile(exportRecordFile(ctx, post.slug), ExportRecord, record);
		});
		// The scope ends with `write`: if it failed, each `acquireRelease` in it undoes its own file.
		yield* Effect.scoped(write);

		// Only once the record names the new copies: an export that fails leaves the last one whole.
		for (const { beat, pictures = [] } of exported) {
			const replaced = lastCopies(beat).filter(
				(last) => !pictures.some((p) => p.file === last.file),
			);
			// One that can't be deleted is only left over, and the export is done.
			yield* Effect.ignore(removeCopies(beatFolder(folder, beat), replaced));
		}

		for (const group of alikeBeats(exported)) {
			warnings.push(`Beats ${group.join(", ")} start alike. ${DOWNLOAD}`);
		}
		return {
			folder,
			lines,
			skipped,
			notes,
			warnings,
			...nextAfterExport(post.slug, lines.length),
		};
	}),
	render: (o) =>
		[
			o.lines.length === 0 ? "No beat to export." : textOf(o.lines, o.notes),
			...o.skipped.map(({ beat, reason }) => `Skipped beat ${beat}: ${reason}.`),
			...o.warnings,
			...(o.lines.length === 0 ? [] : [`Saved in ${join(o.folder, "prompts.txt")}`]),
			`Next: ${o.next}`,
		].join("\n"),
});

/** The blocks to read and paste: the notes, then per beat a header and its line on its own. */
const textOf = (
	lines: ReadonlyArray<typeof ExportedLine.Type>,
	notes: ReadonlyArray<string>,
): string =>
	[
		"Lines for Midjourney: paste each into its prompt box.",
		...notes,
		...lines.flatMap(({ beat, words, line, attach }) => [
			"",
			`Beat ${beat} · ${words}`,
			line,
			...uploadLines(attach),
		]),
	].join("\n");

const uploadLines = (attach: typeof Attach.Type): ReadonlyArray<string> => [
	...(attach.folder === undefined ? [] : [`  Pictures to upload, in ${attach.folder}:`]),
	...(attach.characters.length === 0
		? []
		: [`  Character references: ${attach.characters.join(", ")}`]),
	...(attach.styles.length === 0 ? [] : [`  Style references: ${attach.styles.join(", ")}`]),
	...(attach.continueFrom === undefined
		? []
		: [
				`  Carries on from beat ${attach.continueFrom}: drag the picture you chose for it from your Midjourney page into the prompt bar.`,
			]),
	...(attach.publicPeople === undefined
		? []
		: [
				`  The photos of ${attach.publicPeople.join(" and ")} you upload will be public on Midjourney too.`,
			]),
];

/** Refuses a post whose script the user hasn't approved as it stands, as `image generate` does. */
const refuseUnapproved = (post: Post) => {
	if (isScriptApproved(post)) return Effect.void;
	const changed = changesSinceApproval(post);
	return Effect.fail(
		fail(
			"needs-approval",
			changed.length === 0
				? `${post.slug}'s script isn't approved, so there are no lines to make images from yet.`
				: `${post.slug} changed since the user approved it (${changed.join(", ")}), so there are no lines to make images from yet.`,
			`Ask the user to read it and approve it in their own terminal: ${typed(`script approve --post ${post.slug}`)}`,
			[
				userStep(
					`script approve --post ${post.slug}`,
					"the user's decision, in their own terminal",
				),
			],
		),
	);
};

/** A picture to upload: where it is, and whose it is, which names its copy. */
interface PictureToCopy {
	readonly from: string;
	readonly who: string;
}

interface PicturesToCopy {
	readonly characters: ReadonlyArray<PictureToCopy>;
	readonly styles: ReadonlyArray<PictureToCopy>;
}

/** A beat's line, made and checked, before anything is written. */
interface PlannedLine {
	readonly beat: Beat;
	readonly prompt: string;
	readonly made: MidjourneyLine;
	readonly pictures: PicturesToCopy;
}

/** The beat's pictures to upload; fails when an approved one is missing. */
const picturesOf = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beat: Beat,
	world: string | undefined,
) {
	const { characters, styles } = picturesToUpload(referencesIn(post, beat, world));
	const find = Effect.fnUntraced(function* (reference: Reference) {
		const who = "character" in reference ? reference.character : "style";
		const from = pictureFile(ctx, post, reference);
		if (from === undefined || !existsSync(from)) {
			return yield* fail(
				"not-found",
				`Beat ${beat.index}'s approved picture of ${who} is missing: ${from ?? "it has no file"}.`,
				`Restore it, or ask the user to approve the script again with the pictures there are: ${typed(`script approve --post ${post.slug}`)}`,
			);
		}
		return { from, who };
	});
	return {
		characters: yield* Effect.forEach(characters, find),
		styles: yield* Effect.forEach(styles, find),
	};
});

/** Where a beat's pictures to upload are copied. */
const beatFolder = (folder: string, index: number) =>
	join(folder, `beat-${String(index).padStart(2, "0")}`);

/** Whether `file` still holds the bytes an export copied, not a file the user put in its place. */
const isOurCopy = (dir: string, { file, hash }: CopiedPicture): boolean =>
	existsSync(join(dir, file)) && hashBytes(readFileSync(join(dir, file))) === hash;

/** The copy of a picture in `dir`: the last export's when it's still there, else a new one. */
const placePicture = Effect.fnUntraced(function* (
	dir: string,
	{ from, who }: PictureToCopy,
	lastCopies: ReadonlyArray<CopiedPicture>,
) {
	const { hash, kept } = yield* fileStep(() => {
		const hash = hashBytes(readFileSync(from));
		// By name too: one image may be a character's picture and the world's, with a copy for each.
		const kept = lastCopies.find(
			(last) =>
				last.hash === hash && last.file.replace(/-\d+\.jpg$/u, "") === who && isOurCopy(dir, last),
		);
		return { hash, kept };
	}, `Check that ${from} and ${dir} can be read, then run it again.`);
	return kept ?? (yield* copyPicture(dir, from, who, hash));
});

/**
 * Copies one picture into `dir`, named by whose it is and the first free number: a file there may
 * be the user's, or the last export's. The copy is deleted if the export then fails, since no
 * record would name it.
 */
const copyPicture = (dir: string, from: string, who: string, hash: string) =>
	Effect.acquireRelease(
		fileStep((): CopiedPicture => {
			mkdirSync(dir, { recursive: true });
			let n = 1;
			while (existsSync(join(dir, `${who}-${n}.jpg`))) n += 1;
			const file = `${who}-${n}.jpg`;
			copyFileSync(from, join(dir, file), constants.COPYFILE_EXCL);
			return { file, hash };
		}, canWrite(dir)),
		(copy, exit) => (Exit.isSuccess(exit) ? Effect.void : Effect.ignore(removeCopies(dir, [copy]))),
	);

/** Deletes from `dir` the copies that are still ours. */
const removeCopies = (dir: string, copies: ReadonlyArray<CopiedPicture>) =>
	fileStep(() => {
		for (const copy of copies) if (isOurCopy(dir, copy)) rmSync(join(dir, copy.file));
	}, canWrite(dir));

/** Writes `text` to `file`, and puts back what it held if the export then fails. */
const replaceText = (file: string, text: string) =>
	Effect.acquireRelease(
		fileStep(
			() => (existsSync(file) ? readFileSync(file, "utf8") : undefined),
			canWrite(file),
		).pipe(Effect.tap(() => writeFileAtomic(file, text))),
		(before, exit) => {
			if (Exit.isSuccess(exit)) return Effect.void;
			return Effect.ignore(
				before === undefined
					? fileStep(() => rmSync(file, { force: true }), canWrite(file))
					: writeFileAtomic(file, before),
			);
		},
	);

const canWrite = (path: string) => `Check that ${path} can be written, then run it again.`;

const nextAfterExport = (slug: string, lines: number) =>
	lines === 0
		? {
				next: `Nothing to make in Midjourney. See the post: post show --post ${slug}`,
				nextSteps: [agentStep("post_show", { post: slug })],
			}
		: {
				next: `The user makes the pictures in Midjourney and downloads the ones they like; then: image import --post ${slug}`,
				nextSteps: [
					userStep(undefined, "the user makes the pictures in Midjourney and downloads them"),
					agentStep("image_import", { post: slug }),
				],
			};
