// What changed in the watched posts, as a stream the review page listens to. Every second it reads
// each post's `post.json` and stamps the files beside it that matter: the strip of beats, what was
// exported for Midjourney, and what its script was approved with (pictures, worlds, brand). Then it
// compares them with the last look. Polling, not file watching: renders replace files by renaming
// new ones over them, which macOS's file watching loses track of, and a few small reads a second
// cost nothing.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { CoverPlatform } from "@shorts-studio/domain/cover";
import type { Context, Post } from "@shorts-studio/manifest";
import {
	CarouselPlatform,
	characterFolder,
	namedCharacters,
	postDir,
	readPost,
	worldFile,
	worldPicturesFolder,
	worldsInUse,
} from "@shorts-studio/manifest";
import { type Duration, Effect, Schedule, Stream } from "effect";
import { brandFile } from "../brand-files.ts";
import { exportRecordFile } from "../operations/image-export.ts";
import { SHEETS_DIR } from "./files.ts";

/** What the page reloads: the video only for `draft`; the post's details for every change. */
export type ChangedPart = "post" | "draft" | "slides" | "covers" | "sheets" | "gone";

export interface PostChange {
	readonly slug: string;
	readonly parts: ReadonlyArray<ChangedPart>;
}

/** One look at a post: just enough to tell what changed since the last. */
export interface PostSnapshot {
	readonly revision: number | undefined;
	/** The draft's hash. */
	readonly draft: string | undefined;
	/** Each platform's slide render id, joined. */
	readonly slides: string;
	/** Each platform's cover hash, joined. */
	readonly covers: string;
	/** The sheets folder's identity: `draft preview --sheet` replaces it whole, as a new folder. */
	readonly sheets: string;
	/** `export.json`'s identity: `image export` writes it and leaves `post.json` as it is. */
	readonly exported: string;
	/** What its script is approved with outside `post.json`: its pictures, worlds and brand file. */
	readonly approvedWith: string;
	/** Why `post.json` couldn't be read, when it couldn't. */
	readonly unreadable: string | undefined;
}

/** What tells a file or folder changed from the one before; `none` when it isn't there. */
const stampOf = (path: string): string => {
	try {
		const stat = statSync(path);
		return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
	} catch {
		return "none";
	}
};

/** Each file in `folder` with its stamp: one edited in place leaves the folder's own unchanged. */
const folderStampOf = (folder: string): string => {
	try {
		return readdirSync(folder)
			.sort()
			.map((name) => `${name} ${stampOf(join(folder, name))}`)
			.join(",");
	} catch {
		return "none";
	}
};

/** Stamps only, never the files' bytes: this runs every second. */
const approvedWithOf = (ctx: Context, post: Post): string =>
	[
		stampOf(
			post.brand === undefined
				? join(ctx.paths.data, "brand.json")
				: brandFile(ctx.paths.data, post.brand),
		),
		...namedCharacters(post).map((name) => folderStampOf(characterFolder(ctx, name))),
		...worldsInUse(post).flatMap((name) => [
			stampOf(worldFile(ctx, name)),
			folderStampOf(worldPicturesFolder(ctx, name)),
		]),
	].join(";");

/** The parts of a look that need nothing from `post.json`, so they're there when it can't be read. */
type Stamps = Pick<PostSnapshot, "sheets" | "exported">;

const snapshotOfPost = (ctx: Context, post: Post, stamps: Stamps): PostSnapshot => ({
	revision: post.revision,
	draft: post.draft?.hash,
	slides: CarouselPlatform.literals
		.map((platform) => post.carousel?.[platform]?.render?.id ?? "")
		.join(","),
	covers: CoverPlatform.literals.map((platform) => post.covers?.[platform]?.hash ?? "").join(","),
	...stamps,
	approvedWith: approvedWithOf(ctx, post),
	unreadable: undefined,
});

/** A look at the post `slug` now; one that can't be read is a snapshot too, never a failure. */
export const snapshotOf = (ctx: Context, slug: string): Effect.Effect<PostSnapshot> => {
	const stamps = {
		sheets: stampOf(join(postDir(ctx, slug), SHEETS_DIR)),
		exported: stampOf(exportRecordFile(ctx, slug)),
	};
	return readPost(ctx, slug).pipe(
		Effect.map((post) => snapshotOfPost(ctx, post, stamps)),
		Effect.catch((error) =>
			Effect.succeed({
				revision: undefined,
				draft: undefined,
				slides: "",
				covers: "",
				...stamps,
				approvedWith: "",
				unreadable: error.message,
			}),
		),
	);
};

/** Every part, for a post the page hasn't seen as it is now. */
const EVERY_PART: ReadonlyArray<ChangedPart> = ["post", "draft", "slides", "covers", "sheets"];

/**
 * What changed in one post between two looks. A post that can't be read shows only its error, so
 * it's a change of `post` alone; once readable again, the page reloads it whole.
 */
const partsChanged = (before: PostSnapshot, after: PostSnapshot): ReadonlyArray<ChangedPart> => {
	if (after.unreadable !== undefined) {
		return after.unreadable === before.unreadable ? [] : ["post"];
	}
	if (before.unreadable !== undefined) return EVERY_PART;
	const parts: Array<ChangedPart> = [];
	if (
		before.revision !== after.revision ||
		before.exported !== after.exported ||
		before.approvedWith !== after.approvedWith
	)
		parts.push("post");
	if (before.draft !== after.draft) parts.push("draft");
	if (before.slides !== after.slides) parts.push("slides");
	if (before.covers !== after.covers) parts.push("covers");
	if (before.sheets !== after.sheets) parts.push("sheets");
	return parts;
};

/**
 * Every post that changed between two looks: posts that changed, that came into the selection
 * (all of them `post`), and that left it (`gone`).
 */
export const changesBetween = (
	before: ReadonlyMap<string, PostSnapshot>,
	after: ReadonlyMap<string, PostSnapshot>,
): ReadonlyArray<PostChange> => {
	const changed: Array<PostChange> = [];
	for (const [slug, now] of after) {
		const then = before.get(slug);
		const parts = then === undefined ? EVERY_PART : partsChanged(then, now);
		if (parts.length > 0) changed.push({ slug, parts });
	}
	for (const slug of before.keys()) {
		if (!after.has(slug)) changed.push({ slug, parts: ["gone"] });
	}
	return changed;
};

/**
 * The changes in the posts `selected` names, looked at every `every`, as a stream of non-empty
 * batches. `selected` runs at each look, so a selection by day or stage takes in posts that
 * reach it later. The first look is the page's starting point, so it emits nothing.
 */
export const watchChanges = <E, R>(
	ctx: Context,
	selected: Effect.Effect<ReadonlyArray<string>, E, R>,
	every: Duration.Input = "1 second",
): Stream.Stream<ReadonlyArray<PostChange>, E, R> => {
	const look = Effect.flatMap(selected, (slugs) =>
		Effect.map(
			Effect.forEach(slugs, (slug) => snapshotOf(ctx, slug)),
			(snapshots) => new Map(slugs.map((slug, i) => [slug, snapshots[i] as PostSnapshot])),
		),
	);
	return Stream.fromEffectSchedule(look, Schedule.spaced(every)).pipe(
		Stream.mapAccum(
			(): ReadonlyMap<string, PostSnapshot> | undefined => undefined,
			(last, now) => {
				const changed = last === undefined ? [] : changesBetween(last, now);
				return [now, changed.length === 0 ? [] : [changed]] as const;
			},
		),
	);
};
