// `draft preview`: a picture of exactly what the draft shows, without rendering it. `--at` draws
// one frame, its text by the draft's own text renderer, in well under a second; `--sheet` draws
// every beat's middle frame in labelled sheets. An agent looks at these after each change instead
// of rendering the whole draft.
//
// Previews go in the post's `previews/`: each replaces the last of its kind, so the folder stays
// small without anything deleting it. A frame takes no lock; sheets take one render slot, and swap
// their folder in whole under a short lock, so two runs never leave a mix.

import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { FRAME, frameOf, motionAt, motionOf, PREVIEW } from "@shorts-studio/domain/direction";
import { fail } from "@shorts-studio/domain/errors";
import type { Beat, Post } from "@shorts-studio/domain/post";
import {
	beatAtFrame,
	cellRect,
	frameAt,
	middleFrame,
	type SheetGrid,
	sheetGrid,
	sheetsOf,
} from "@shorts-studio/domain/preview";
import { beatWhere, clockTime } from "@shorts-studio/domain/problems";
import { Effect, Schema, Stream } from "effect";
import type { Context } from "../context.ts";
import { ensureDir, fileStep, writeFileAtomic } from "../files.ts";
import { draftInputHash, type Freshness, freshnessOf } from "../freshness.ts";
import { busyPost, withLock } from "../lock.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { type DraftText, LayoutDrawer, Renderer, type StillPicture } from "../ports.ts";
import { postDir, readPost } from "../post-store.ts";
import { withRenderSlot } from "../slots.ts";
import { draftTextAndCaptions } from "./draft.ts";
import { nextStep } from "./post.ts";

const PREVIEWS = "previews";
const SHEETS = "sheets";

/** What beat `beat` shows on frame `frame` of the draft, from its files. */
const pictureAt = (dir: string, beat: Beat, frame: number): StillPicture => {
	const intoBeat = frame - frameOf(beat.start);
	if (beat.clip !== undefined) {
		// A held clip keeps its last frame for the rest of the beat; one the beat outgrew shows its
		// last frame too, and the result says it's too short.
		const clipFrame = Math.min(intoBeat, beat.clip.frames - 1);
		return {
			kind: "clip",
			file: join(dir, beat.clip.file),
			second: clipFrame / FRAME.fps,
			focus: beat.clip.focus,
		};
	}
	if (beat.image === undefined) return { kind: "none" };
	const frames = Math.max(1, frameOf(beat.end) - frameOf(beat.start));
	return {
		kind: "image",
		file: join(dir, beat.image.file),
		view: motionAt(motionOf(beat.moment, beat.motion), intoBeat, frames),
	};
};

/** A picture whose file is gone shows as nothing, as `draft check` reports it. */
const withFile = (picture: StillPicture, exists: (file: string) => boolean): StillPicture =>
	picture.kind === "none" || exists(picture.file) ? picture : { kind: "none" };

/** What a render would refuse that a preview still draws, in words. */
const staleWarnings = (fresh: Freshness): ReadonlyArray<string> => [
	...(fresh.transcript === "other-audio"
		? ["the transcript was made from other audio: the captions are of the old words"]
		: []),
	...(fresh.beats === "stale" ? ["the beats were cut from an earlier transcript"] : []),
	...fresh.images
		.filter(({ why }) => why === "changed" || why === "pending")
		.map(({ beat, why }) =>
			why === "changed"
				? `beat ${beat}'s image no longer matches its prompt and seed`
				: `beat ${beat}'s image is still being made`,
		),
	...fresh.clips.map(({ beat, why }) =>
		why === "file-gone"
			? `beat ${beat}'s clip file is gone`
			: `beat ${beat}'s clip is shorter than the beat`,
	),
];

/** The beats and audio a preview needs, or what to do first. */
const previewable = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const beats = post.beats?.items ?? [];
		if (post.audio === undefined || beats.length === 0) {
			return yield* fail(
				"not-found",
				`${post.slug} has no beats to preview yet.`,
				yield* nextStep(ctx, post),
			);
		}
		return { audio: post.audio, beats };
	});

/** The previews folder, made if needed. */
const previewsDir = (ctx: Context, slug: string) =>
	Effect.as(ensureDir(join(postDir(ctx, slug), PREVIEWS)), join(postDir(ctx, slug), PREVIEWS));

/** A scoped folder inside `parent`, removed when the scope closes, whatever happened. */
const scopedTempDir = (parent: string, prefix: string) =>
	Effect.acquireRelease(
		fileStep(() => mkdtempSync(join(parent, prefix)), `Check that ${parent} can be written.`),
		(dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
	);

const AtResult = Schema.Struct({
	frame: Schema.Int,
	time: Schema.String,
	beat: Schema.Int,
	/** What the beat shows there: an image, a clip, or nothing (a grey frame). */
	picture: Schema.Literals(["image", "clip", "none"]),
});

const SheetCell = Schema.Struct({
	beat: Schema.Int,
	frame: Schema.Int,
	/** Where the beat's picture is in the sheet, in pixels; its label is just below. */
	rect: Schema.Struct({ x: Schema.Int, y: Schema.Int, width: Schema.Int, height: Schema.Int }),
});

const SheetResult = Schema.Struct({ file: Schema.String, cells: Schema.Array(SheetCell) });

/** Draws frame `frame`, in `beat`, with `text` into `output`; returns what it showed. */
const drawFrame = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	text: DraftText,
	shot: { readonly beat: Beat; readonly frame: number },
	width: number,
	output: string,
) {
	const { beat, frame } = shot;
	const picture = withFile(pictureAt(postDir(ctx, post.slug), beat, frame), existsSync);
	yield* (yield* Renderer).still({ picture, frame, text, width, output });
	return picture;
});

/** `--at`: one frame, written as `previews/frame.jpg` (`frame.png` at full size). */
const previewAt = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	text: DraftText,
	at: string,
	full: boolean,
) {
	const { audio, beats } = yield* previewable(ctx, post);
	const asked = frameAt(at, audio.durationSec);
	if ("refused" in asked) {
		return yield* fail("usage", asked.refused, "Ask for a moment inside the video.");
	}
	const dir = yield* previewsDir(ctx, post.slug);
	const file = join(dir, full ? "frame.png" : "frame.jpg");
	// Drawn beside its place under a name of its own, then renamed in, so a reader never sees
	// half a picture and two previews at once never write the same file.
	const drawing = join(dir, `.frame-${process.pid}-${randomUUID()}${extname(file)}`);
	const beat = beatAtFrame(beats, asked.frame) as Beat;
	const picture = yield* drawFrame(
		ctx,
		post,
		text,
		{ beat, frame: asked.frame },
		full ? FRAME.width : PREVIEW.width,
		drawing,
	).pipe(Effect.onError(() => Effect.sync(() => rmSync(drawing, { force: true }))));
	yield* fileStep(() => renameSync(drawing, file), `Check that ${dir} can be written.`);
	return {
		files: [file],
		at: {
			frame: asked.frame,
			time: clockTime(asked.frame / FRAME.fps),
			beat: beat.index,
			picture: picture.kind,
		},
	};
});

/** A cell's label: the beat, its start, and what's missing. */
const labelOf = (beat: Beat, picture: StillPicture): string => {
	const missing = beat.clip === undefined ? "no image" : "no clip file";
	return `${beatWhere(beat.index, beat.start)}${picture.kind === "none" ? ` · ${missing}` : ""}`;
};

/** One sheet of beats: their middle frames, drawn two at a time, then laid out in a grid. */
const drawSheet = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	text: DraftText,
	beats: ReadonlyArray<Beat>,
	cellsDir: string,
) {
	const grid: SheetGrid = sheetGrid(beats.length);
	const cells = yield* Effect.forEach(
		beats,
		(beat) =>
			Effect.gen(function* () {
				const frame = middleFrame(beat);
				const output = join(cellsDir, `beat-${beat.index}.jpg`);
				const picture = yield* drawFrame(ctx, post, text, { beat, frame }, grid.cell.width, output);
				const bytes = yield* fileStep(
					() => new Uint8Array(readFileSync(output)),
					`Check that ${cellsDir} can be read.`,
				);
				return { beat, frame, picture: bytes, label: labelOf(beat, picture) };
			}),
		{ concurrency: 2 },
	);
	const jpeg = yield* (yield* LayoutDrawer).sheet({
		cells: cells.map(({ picture, label }) => ({ picture, label })),
		grid,
		fonts: text.fonts,
	});
	return {
		jpeg,
		cells: cells.map(({ beat, frame }, i) => ({
			beat: beat.index,
			frame,
			rect: cellRect(grid, i),
		})),
	};
});

/**
 * `--sheet`: every beat in sheets of `PREVIEW.sheet.cells`, drawn into a folder of their own that
 * replaces `previews/sheets/` whole, under a short lock.
 */
const previewSheets = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	text: DraftText,
	mode: RunMode,
) {
	const { beats } = yield* previewable(ctx, post);
	const dir = yield* previewsDir(ctx, post.slug);
	return yield* Effect.scoped(
		Effect.gen(function* () {
			const drawing = yield* scopedTempDir(dir, ".sheets-");
			const cellsDir = yield* scopedTempDir(dir, ".cells-");
			const sheets = yield* withRenderSlot(
				ctx,
				post.slug,
				"draft preview",
				mode,
				Stream.fromIterable(sheetsOf(beats)).pipe(
					// One sheet at a time, each written as soon as it's drawn.
					Stream.mapEffect((page) => drawSheet(ctx, post, text, page, cellsDir)),
					Stream.zipWithIndex,
					Stream.mapEffect(([sheet, i]) =>
						Effect.as(writeFileAtomic(join(drawing, `sheet-${i + 1}.jpg`), sheet.jpeg), {
							file: join(dir, SHEETS, `sheet-${i + 1}.jpg`),
							cells: sheet.cells,
						}),
					),
					Stream.runCollect,
				),
			);
			yield* swapIn(ctx, post.slug, drawing, join(dir, SHEETS));
			return { files: sheets.map((sheet) => sheet.file), sheets };
		}),
	);
});

/** Replaces `target` with the folder `drawn`, under `previews.lock`, so readers see one whole set. */
const swapIn = (ctx: Context, slug: string, drawn: string, target: string) =>
	withLock(
		join(postDir(ctx, slug), PREVIEWS, "previews.lock"),
		"draft preview",
		busyPost(slug),
		fileStep(() => {
			rmSync(target, { recursive: true, force: true });
			renameSync(drawn, target);
			// A temporary folder is made private; the sheets are as readable as the rest of the post.
			chmodSync(target, 0o755);
		}, `Check that ${target} can be replaced.`),
		{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
	);

export const draftPreview = defineOperation({
	name: "draft_preview",
	description:
		"Look at the draft without rendering it. --at <time> draws that frame (12.3, 0:12.3 or 370f), with its captions and hook drawn by the draft's own text renderer, 540 px wide (--full: 1080×1920 PNG). --sheet draws every beat's middle frame in labelled sheets of 12. Over MCP the pictures come back with the result. Each preview replaces the last of its kind in the post's previews/ folder.",
	params: {
		post: p.string("Post slug"),
		at: p.optional(p.string("The moment to draw: seconds (12.3), 0:12.3, or a frame (370f)")),
		sheet: p.boolean("Draw every beat in labelled sheets instead"),
		full: p.boolean("With --at: full size, 1080×1920 PNG"),
	},
	output: Schema.Struct({
		/** The pictures drawn, in order. */
		files: Schema.Array(Schema.String),
		/** `draftInputHash` when drawn: whether these pictures show what the draft now shows. */
		inputHash: Schema.String,
		/** What a render would refuse that the preview drew anyway. */
		stale: Schema.Array(Schema.String),
		at: Schema.optionalKey(AtResult),
		sheets: Schema.optionalKey(Schema.Array(SheetResult)),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("draft_preview")(function* (input, ctx, mode: RunMode) {
		const bothOrNeither = (input.at === undefined) === !input.sheet;
		if (bothOrNeither) {
			return yield* fail(
				"usage",
				"draft preview takes either --at <time> or --sheet.",
				`draft preview --post ${input.post} --at 0:12.3, or --sheet`,
			);
		}
		if (input.sheet && input.full) {
			return yield* fail(
				"usage",
				"--full is for one frame: a sheet of full-size frames would be too big to look at.",
				`draft preview --post ${input.post} --at <time> --full`,
			);
		}
		const post = yield* readPost(ctx, input.post);
		// Fails before the fonts and layout load, so a post without beats gets its next step.
		yield* previewable(ctx, post);
		const { text } = yield* draftTextAndCaptions(ctx, post);
		const drawn =
			input.at === undefined
				? yield* previewSheets(ctx, post, text, mode)
				: yield* previewAt(ctx, post, text, input.at, input.full);
		const renderer = yield* Renderer;
		return {
			...drawn,
			inputHash: draftInputHash(post, renderer.videoVersion),
			stale: staleWarnings(yield* freshnessOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			...o.stale.map((why) => `Note: ${why}.`),
			...(o.at === undefined
				? []
				: [
						`Frame ${o.at.frame} (${o.at.time}), beat ${o.at.beat}${o.at.picture === "none" ? ", no image" : ""}:`,
					]),
			...o.files,
		].join("\n"),
	// A full-size picture goes by its path only: too big to send with every call.
	pictures: (o) => o.files.filter((file) => file.endsWith(".jpg")),
});
