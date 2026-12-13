// The files the review page may serve from a post: the draft, the strip of beats, each beat's
// current picture, each platform's slides and the covers, looked up by what they are, never by a
// path from the address. A post's folder also holds post.json, the audio and the history, which
// the page never needs.

import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import type { CoverPlatform } from "@shorts-studio/domain/cover";
import type { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import type { Post } from "@shorts-studio/domain/post";

/** Where `draft preview --sheet` leaves the strip of beats. */
export const SHEETS_DIR = join("previews", "sheets");

const SHEET_FILE = /^sheet-(\d+)\.jpg$/u;

/** What the page asks for. Numbers count from 1, as the page shows them. */
export type ServedFile =
	| { readonly kind: "draft" }
	| { readonly kind: "sheet"; readonly n: number }
	/** A beat's current picture, by the beat's own number, which counts from 0. */
	| { readonly kind: "beat"; readonly n: number }
	| { readonly kind: "slide"; readonly platform: CarouselPlatform; readonly n: number }
	| { readonly kind: "cover"; readonly platform: CoverPlatform };

/** How many sheets the strip of beats has now, in `dir` (a post's folder). */
export const sheetCount = (dir: string): number => {
	const sheets = join(dir, SHEETS_DIR);
	if (!existsSync(sheets)) return 0;
	return readdirSync(sheets).filter((name) => SHEET_FILE.test(name)).length;
};

/** The file `wanted` names, relative to the post's folder, or undefined when it has none. */
const relativeFileOf = (post: Post, dir: string, wanted: ServedFile): string | undefined => {
	switch (wanted.kind) {
		case "draft":
			return post.draft?.file;
		case "sheet": {
			const file = join(SHEETS_DIR, `sheet-${wanted.n}.jpg`);
			return existsSync(join(dir, file)) ? file : undefined;
		}
		case "beat":
			return post.beats?.items.find((beat) => beat.index === wanted.n)?.image?.file;
		case "slide":
			return post.carousel?.[wanted.platform]?.render?.slides[wanted.n - 1]?.file;
		case "cover":
			return post.covers?.[wanted.platform]?.file;
	}
};

/** Whether `path` is inside `dir` once both are resolved, links included. */
const staysInside = (dir: string, path: string): boolean => {
	try {
		const root = realpathSync(dir);
		return realpathSync(path).startsWith(root + sep);
	} catch {
		return false;
	}
};

/**
 * The file `wanted` names in the post's folder `dir`, relative to it, or undefined when it has
 * none, it's gone, or it leads out of the folder: a hand-edited `post.json` or a link can point
 * anywhere.
 */
export const servedFileOf = (post: Post, dir: string, wanted: ServedFile): string | undefined => {
	const file = relativeFileOf(post, dir, wanted);
	return file !== undefined && staysInside(dir, join(dir, file)) ? file : undefined;
};
