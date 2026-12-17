// `image export --for midjourney`: a line per beat for the user to paste into Midjourney's own
// app, and the pictures to upload with it, copied under short names into the post's
// `midjourney/` folder. Midjourney has no API and its terms forbid automating it, so this only
// writes text and files; `image import` brings the downloads back.
//
// It follows the approved script, as `image generate` does: the user's time and plan are spent
// on these lines too. It records what it exported in `midjourney/export.json`, so a download made
// from a line since changed reads as stale rather than unknown.

import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fail } from "@shorts-studio/domain/errors";
import {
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
import { Effect, Result, Schema } from "effect";
import { pictureFile, traitsByName } from "../characters.ts";
import type { Context } from "../context.ts";
import { ensureDir, fileStep, writeFileAtomic, writeJsonFile } from "../files.ts";
import { midjourneyLineOf, type SentWorld, sentWorldOf } from "../image-look.ts";
import { beatsOfPost } from "../inputs.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost, refuseArchived } from "../post-store.ts";
import { agentStep, userStep } from "../steps.ts";
import { usableWorld } from "../worlds.ts";
import { NextFields } from "./post.ts";

/** The folder in a post an export writes into, and import reads its record from. */
export const exportFolder = (ctx: Context, slug: string): string =>
	join(postDir(ctx, slug), "midjourney");

/** What the post last exported, or undefined when it never did or the record can't be read. */
export const readExportRecord = (ctx: Context, slug: string): ExportRecord | undefined => {
	const file = join(exportFolder(ctx, slug), "export.json");
	if (!existsSync(file)) return undefined;
	// A record the user edited by hand only loses stale detection: the next export rewrites it.
	const read = Schema.decodeUnknownResult(Schema.fromJsonString(ExportRecord))(
		readFileSync(file, "utf8"),
	);
	return Result.isSuccess(read) ? read.success : undefined;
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

/** The names `copyPictures` gives: a character's (`maria-2.jpg`) or the world's (`style-1.jpg`). */
const COPIED_NAME = /^[a-z0-9][a-z0-9-]*-\d+\.jpg$/u;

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
		const exported: Array<ExportedBeat> = [];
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
			const { people, ...attach } = yield* copyPictures(ctx, post, beat, worldName, folder);
			lines.push({
				beat: beat.index,
				words: firstWords(beat.text),
				line: made.line,
				attach: { ...attach, ...(stealth || people.length === 0 ? {} : { publicPeople: people }) },
			});
			exported.push({ beat: beat.index, prompt, text: made.text });
		}
		for (const group of alikeBeats(exported)) {
			warnings.push(`Beats ${group.join(", ")} start alike. ${DOWNLOAD}`);
		}

		const notes = [
			BILLING,
			...(stealth ? [] : [PUBLIC]),
			...(lines.length === 0 ? [] : [SHARP, DOWNLOAD]),
		];
		if (lines.length > 0) {
			yield* ensureDir(folder);
			yield* writeFileAtomic(join(folder, "prompts.txt"), `${textOf(lines, notes)}\n`);
			const record = nextRecord(
				readExportRecord(ctx, post.slug),
				exported,
				ctx.now().toISOString(),
			);
			yield* writeJsonFile(join(folder, "export.json"), ExportRecord, record);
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
			`Ask the user to read it and approve it in their own terminal: script approve --post ${post.slug}`,
			[
				userStep(
					`script approve --post ${post.slug}`,
					"the user's decision, in their own terminal",
				),
			],
		),
	);
};

/**
 * Copies the beat's pictures to upload into `<folder>/beat-NN/`, named by whose they are, after
 * clearing what an earlier export put there. Returns them as the user will see them.
 */
const copyPictures = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beat: Beat,
	world: string | undefined,
	folder: string,
) {
	const { characters, styles } = picturesToUpload(referencesIn(post, beat, world));
	const dir = join(folder, `beat-${String(beat.index).padStart(2, "0")}`);
	// Only the pictures an earlier export copied go: anything else the user put there stays.
	yield* fileStep(() => {
		for (const name of existsSync(dir) ? readdirSync(dir) : []) {
			if (COPIED_NAME.test(name)) rmSync(join(dir, name), { force: true });
		}
	}, `Check that ${dir} can be written, then run it again.`);
	const copy = Effect.fnUntraced(function* (reference: Reference, name: string) {
		const from = pictureFile(ctx, post, reference);
		if (from === undefined || !existsSync(from)) {
			return yield* fail(
				"not-found",
				`Beat ${beat.index}'s approved picture ${name} is missing: ${from ?? "it has no file"}.`,
				`Restore it, or ask the user to approve the script again with the pictures there are: script approve --post ${post.slug}`,
			);
		}
		yield* ensureDir(dir);
		yield* fileStep(
			() => copyFileSync(from, join(dir, name)),
			`Check that ${dir} can be written, then run it again.`,
		);
		return name;
	});
	const counts = new Map<string, number>();
	const characterFiles: Array<string> = [];
	for (const reference of characters) {
		const who = "character" in reference ? reference.character : "picture";
		const n = (counts.get(who) ?? 0) + 1;
		counts.set(who, n);
		characterFiles.push(yield* copy(reference, `${who}-${n}.jpg`));
	}
	const styleFiles: Array<string> = [];
	for (const [i, reference] of styles.entries())
		styleFiles.push(yield* copy(reference, `style-${i + 1}.jpg`));
	const previous =
		beat.continues === true ? post.beats?.items.find((b) => b.index === beat.index - 1) : undefined;
	return {
		...(characterFiles.length + styleFiles.length === 0 ? {} : { folder: dir }),
		/** Whose photos go up with the line. */
		people: [...counts.keys()],
		characters: characterFiles,
		styles: styleFiles,
		...(previous === undefined ? {} : { continueFrom: previous.index }),
	};
});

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
