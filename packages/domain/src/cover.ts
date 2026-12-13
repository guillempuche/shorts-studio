// Covers: the still each platform shows before a short plays, with the hook over a picture that
// carries no other text. `cover render` draws one per platform and records it here, so `post show`
// can say when it no longer shows the post's hook or picture, and a run never overwrites a cover
// it didn't make.

import { Schema } from "effect";
import { CopyPlatform, PLATFORM_NAMES } from "./copy.ts";
import { type ClearEdges, drawnRows, type Layout, reachInto } from "./layouts.ts";
import type { Post } from "./post.ts";
import { beatAtFrame } from "./preview.ts";
import type { Problem } from "./problems.ts";
import { COVER, Finish } from "./render/numbers.ts";

/** Covers are for the platforms that have copy: each takes its own hook. */
export const CoverPlatform = CopyPlatform;
export type CoverPlatform = typeof CoverPlatform.Type;

/** Where a cover's hook came from, in the order `hookOf` looks. */
export const HookSource = Schema.Literals(["text", "copy", "script"]);
export type HookSource = typeof HookSource.Type;

/** The picture under a cover's hook: a beat's image or clip, never the rendered draft. */
export const CoverPicture = Schema.Struct({
	beat: Schema.Int,
	/** The draft's frame it was taken at (`--at`); missing for the beat's picture as it is. */
	frame: Schema.optionalKey(Schema.Int),
	kind: Schema.Literals(["image", "clip"]),
	/** The image's or clip's hash when the cover was drawn. */
	sourceHash: Schema.String,
	/** Its world's grade, grain and glow when the cover was drawn; none, or a cover from before. */
	finish: Schema.optionalKey(Finish),
});
export type CoverPicture = typeof CoverPicture.Type;

export const Cover = Schema.Struct({
	/** Relative to the post folder: `covers/<platform>.png`. */
	file: Schema.String,
	hash: Schema.String,
	hook: Schema.String,
	hookFrom: HookSource,
	picture: CoverPicture,
	layout: Schema.String,
	/** How the text was drawn: the drawer, the look, the layout and the font files. */
	look: Schema.String,
	at: Schema.String,
});
export type Cover = typeof Cover.Type;

export const Covers = Schema.Struct({
	instagram: Schema.optionalKey(Cover),
	tiktok: Schema.optionalKey(Cover),
	youtube: Schema.optionalKey(Cover),
});
export type Covers = typeof Covers.Type;

/** Text as one line: line breaks and runs of spaces become one space; empty is none. */
const oneLine = (text: string | undefined): string | undefined => {
	const line = text?.replace(/\s+/gu, " ").trim();
	return line === "" ? undefined : line;
};

/**
 * The hook a cover takes: `text` when given (a flag beats what's stored), then the platform's copy
 * hook, then the script's. Undefined when there's none.
 */
export const hookOf = (
	post: Post,
	platform: CoverPlatform,
	text: string | undefined,
): { readonly hook: string; readonly from: HookSource } | undefined => {
	const candidates: ReadonlyArray<readonly [HookSource, string | undefined]> = [
		["text", text],
		["copy", post.copy?.[platform]?.hook],
		["script", post.script?.hook],
	];
	for (const [from, candidate] of candidates) {
		const hook = oneLine(candidate);
		if (hook !== undefined) return { hook, from };
	}
	return undefined;
};

/** What the grid keeps of a cover: the centred band, as the edges it cuts off. */
const GRID_CUT: ClearEdges = {
	top: (COVER.size.height - COVER.grid.height) / 2,
	bottom: (COVER.size.height - COVER.grid.height) / 2,
	left: (COVER.size.width - COVER.grid.width) / 2,
	right: (COVER.size.width - COVER.grid.width) / 2,
};

/** The part of a cover a profile grid shows, in the cover's pixels. */
export const GRID_AREA = {
	x: GRID_CUT.left,
	y: GRID_CUT.top,
	width: COVER.grid.width,
	height: COVER.grid.height,
} as const;

/**
 * How far the hook, drawn with `lines` lines per box (stack by stack, as `LayoutDrawer.measure`
 * lists them), reaches outside the part of the cover `platform`'s profile grid shows.
 */
export const gridProblems = (
	layout: Layout,
	lines: ReadonlyArray<number>,
	textSize: number,
	platform: CoverPlatform,
): ReadonlyArray<Problem> => {
	let firstBox = 0;
	return layout.stacks.flatMap((stack) => {
		const stackLines = lines.slice(firstBox, firstBox + stack.boxes.length);
		firstBox += stack.boxes.length;
		const rows = drawnRows(stack, stackLines, textSize, COVER.size.height);
		const reach = reachInto(stack, rows, GRID_CUT, COVER.size.height);
		return (Object.keys(reach) as ReadonlyArray<keyof ClearEdges>)
			.filter((edge) => reach[edge] > 0)
			.map((edge) => ({
				where: `${layout.name}, hook`,
				what: `reaches past the ${edge} of the 3:4 part ${PLATFORM_NAMES[platform]}'s profile grid shows`,
				amount: Math.ceil(reach[edge]),
				unit: "px",
			}));
	});
};

/** Why a recorded cover no longer shows what it would now. */
export const CoverStale = Schema.Literals(["hook", "picture", "look", "file"]);
export type CoverStale = typeof CoverStale.Type;

/** The hash of what the cover's beat shows now: its image or its clip, as the cover took it. */
const currentSourceOf = (post: Post, picture: CoverPicture): string | undefined => {
	const beat = post.beats?.items.find((b) => b.index === picture.beat);
	return picture.kind === "clip" ? beat?.clip?.hash : beat?.image?.hash;
};

/** Whether two finishes draw the same: the same grade, grain and glow, none counting as none. */
const sameFinish = (a: Finish | undefined, b: Finish | undefined): boolean =>
	a?.grade === b?.grade && a?.grain === b?.grain && a?.glow === b?.glow;

/**
 * Whether the beat the cover took its picture from still shows the same picture, at the same
 * moment, finished the same. A finish that can't be worked out (`unknown`) never counts as changed.
 */
const samePicture = (
	post: Post,
	picture: CoverPicture,
	finishNow: Finish | undefined | "unknown",
): boolean => {
	if (currentSourceOf(post, picture) !== picture.sourceHash) return false;
	if (finishNow !== "unknown" && !sameFinish(picture.finish, finishNow)) return false;
	if (picture.frame === undefined) return true;
	return beatAtFrame(post.beats?.items ?? [], picture.frame)?.index === picture.beat;
};

/**
 * Why `cover` is out of date: the hook it would take now, the picture its beat shows and how its
 * world finishes it (`finishNow`), the look it would be drawn in (`lookNow`, or `unavailable` when
 * that can't be worked out), and whether its file is still the one drawn (`fileHash`, undefined
 * when it's gone). A `--text` hook stays.
 */
export const coverStaleness = (
	post: Post,
	platform: CoverPlatform,
	cover: Cover,
	lookNow: string,
	fileHash: string | undefined,
	finishNow: Finish | undefined | "unknown",
): ReadonlyArray<CoverStale> => {
	const hookNow = cover.hookFrom === "text" ? cover.hook : hookOf(post, platform, undefined)?.hook;
	return [
		...(hookNow === cover.hook ? [] : (["hook"] as const)),
		...(samePicture(post, cover.picture, finishNow) ? [] : (["picture"] as const)),
		...(lookNow === "unavailable" || lookNow === cover.look ? [] : (["look"] as const)),
		...(fileHash === cover.hash ? [] : (["file"] as const)),
	];
};
