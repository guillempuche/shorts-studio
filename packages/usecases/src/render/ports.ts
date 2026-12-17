// The ports the render context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { CaptionGroup, CaptionStyle } from "@shorts-studio/domain/captions";
import type { ShortsError } from "@shorts-studio/domain/errors";
import type { FontFace } from "@shorts-studio/domain/font-file";
import type { BoxRole, Layout } from "@shorts-studio/domain/layouts";
import type { FontRole, ResolvedLook } from "@shorts-studio/domain/look";
import type { Finish, Focus } from "@shorts-studio/domain/manifest/beat-media";
import type { Model } from "@shorts-studio/domain/models";
import type { SheetGrid } from "@shorts-studio/domain/preview";
import type { RenderBeat } from "@shorts-studio/domain/render/numbers";
import { Context, type Effect } from "effect";
import type { ProviderInfo, QueuedRequest } from "../ports.ts";
import type { OwnModels } from "../spending/ports.ts";

/** Where a finished clip is, saved with its request before the download as an image's is. */
export interface ClipMedia {
	readonly url: string;
}

/** What a clip model is asked for: a still to start from, how it should move, and how long. */
export interface ClipAsk {
	/** A JPEG of the beat's image, absolute, small enough to send inline (`ClipTools.still`). */
	readonly image: string;
	readonly prompt: string;
	/** One of the model's `clip.lengths`. */
	readonly seconds: number;
}

export class ClipMaker extends Context.Service<
	ClipMaker,
	ProviderInfo &
		OwnModels & {
			submit(model: Model, ask: ClipAsk): Effect.Effect<QueuedRequest, ShortsError>;
			/**
			 * Waits for the request, then says where its video is. Fails with reason `RequestEnded`
			 * or `RequestGone`, as an image's does.
			 */
			result(request: QueuedRequest): Effect.Effect<ClipMedia, ShortsError>;
			/**
			 * Streams the video to `output` (absolute). Fails with reason `RequestGone` once the
			 * provider no longer has it.
			 */
			download(media: ClipMedia, output: string): Effect.Effect<void, ShortsError>;
		}
>()("shorts-studio/ClipMaker") {}

/**
 * How a clip stores its colours: SDR as it is, HDR (HLG or PQ) that's converted to SDR, or
 * colours that can't be converted safely, and why.
 */
export type ClipColours =
	| { readonly kind: "sdr" }
	| { readonly kind: "hdr"; readonly transfer: "hlg" | "pq" }
	| { readonly kind: "unknown"; readonly why: string };

/** What a clip's video is, as it's shown: upright, so a phone's portrait clip is portrait. */
export interface ClipProbe {
	readonly width: number;
	readonly height: number;
	/** The video's own length, which can be shorter than the file's. */
	readonly durationSec: number;
	readonly hasSound: boolean;
	readonly colours: ClipColours;
}

/** A clip to convert into its working copy. Takes absolute paths. */
export interface ClipConversion {
	readonly input: string;
	/** Where the working copy starts, in seconds: it keeps at most `CLIP.maxSec` from there. */
	readonly from: number;
	readonly output: string;
}

export class ClipTools extends Context.Service<
	ClipTools,
	ProviderInfo & {
		/** Goes in working copies' names, so a new way of converting never reuses an old copy. */
		readonly convertVersion: number;
		/** What `file`'s video is, or undefined when it has none (audio, a still image, cover art). */
		probe(file: string): Effect.Effect<ClipProbe | undefined, ShortsError>;
		/**
		 * Converts a clip into its working copy: upright, 30 fps at a steady rate, SDR, scaled so a
		 * 1080×1920 crop fits whole (`workingSize`). Returns how many frames it has. Fails with
		 * `missing-tool` when its HDR colours can't be converted here.
		 */
		convert(job: ClipConversion): Effect.Effect<{ readonly frames: number }, ShortsError>;
		/** How many frames a working copy has. */
		frames(file: string): Effect.Effect<number, ShortsError>;
		/** A 1080×1920 JPEG of an image, small enough to send inline to a clip model. */
		still(input: string, output: string): Effect.Effect<void, ShortsError>;
		/**
		 * A picture as shorts-studio keeps it: a carousel slide's or a character's reference. Turned
		 * upright by its orientation, at most `longSide` on its long side (`SLIDE_PHOTO_MAX` unless
		 * given), PNG or JPEG by `output`'s extension, without metadata. Fails with `usage` when
		 * `input` isn't a whole picture. Takes absolute paths.
		 */
		photo(
			input: string,
			output: string,
			longSide?: number,
		): Effect.Effect<PictureSize, ShortsError>;
		/** One frame of a working copy, counted from its start, made as `photo` makes pictures. */
		frame(input: string, frame: number, output: string): Effect.Effect<PictureSize, ShortsError>;
	}
>()("shorts-studio/ClipTools") {}

/** A picture's size in pixels, as it's shown. */
export interface PictureSize {
	readonly width: number;
	readonly height: number;
}

/**
 * The longest side a slide's picture keeps: enough for any slide and its crop, and well inside
 * what Takumi decodes (about 8192 px a side).
 */
export const SLIDE_PHOTO_MAX = 4096;

/** A font file text can be drawn with: the brand's, in the data folder's `fonts/`, or shipped. */
export interface FontFile {
	/** Where it's read from: a path on disk, or inside a release binary. */
	readonly file: string;
	readonly face: FontFace;
	/** SHA-256 of its bytes. */
	readonly hash: string;
	readonly source: "brand" | "shipped";
}

/**
 * The fonts a piece of text is drawn with, read once, so what's drawn is what the look hashed.
 * Each role's chain is the families a missing letter falls back through, in order.
 */
export interface TextFonts {
	readonly files: ReadonlyArray<FontFile & { readonly bytes: Uint8Array }>;
	readonly chains: { readonly [Role in FontRole]: ReadonlyArray<string> };
	/** The family libass matches for the caption face it draws (bold): its legacy name. */
	readonly assFamily: string;
	/** One hash of every file's bytes, in order. */
	readonly hash: string;
}

/** The text a draft shows: captions, how they look, and the hook title. */
export interface DraftText {
	readonly groups: ReadonlyArray<CaptionGroup>;
	readonly style: CaptionStyle;
	readonly hook: string | undefined;
	readonly look: ResolvedLook;
	/** A caption layout. */
	readonly layout: Layout;
	readonly fonts: TextFonts;
}

/** A video to render, with paths relative to `cwd` (the post folder). */
export interface DraftJob {
	readonly cwd: string;
	readonly beats: ReadonlyArray<RenderBeat>;
	/** Undefined: a silent video. */
	readonly audio: string | undefined;
	/**
	 * Music under the voice: set `underVoiceLu` under it and ducked while it speaks. Undefined, or
	 * left out by older callers: no bed.
	 */
	readonly music?: string | undefined;
	/** Undefined, or no captions and no hook: nothing is drawn over the beats. */
	readonly text: DraftText | undefined;
	readonly output: string;
}

/** The captions and hook alone, for CapCut: `frames` frames, transparent but for the text. */
export interface OverlayJob {
	readonly cwd: string;
	readonly text: DraftText;
	readonly frames: number;
	readonly output: string;
}

/**
 * What a still shows under its text. Paths are absolute. An image or a clip carries its world's
 * `finish`, drawn as the draft draws it.
 */
export type StillPicture =
	/** An image at one moment of its motion: zoomed by `zoom`, its view at `x`, `y` (0–1) of the room left. */
	| {
			readonly kind: "image";
			readonly file: string;
			readonly view: { readonly zoom: number; readonly x: number; readonly y: number };
			readonly finish?: Finish;
	  }
	/** A clip's working copy at `second`, cropped at its focus as the draft crops it. */
	| {
			readonly kind: "clip";
			readonly file: string;
			readonly second: number;
			readonly focus: Focus;
			readonly finish?: Finish;
	  }
	/** Nothing to show: a grey frame. */
	| { readonly kind: "none" };

/** One frame of the draft as a picture, drawn without rendering the draft. */
export interface StillJob {
	readonly picture: StillPicture;
	/** The draft's frame, which sets the text shown and how far it has entered. */
	readonly frame: number;
	readonly text: DraftText | undefined;
	/** The picture's width; its height keeps 9:16. */
	readonly width: number;
	/** Absolute; a JPEG or a PNG by its extension. */
	readonly output: string;
}

/** Which renderer draws a draft's text, from `render.text` in config.json. */
export type TextRenderer = "ass" | "takumi";

export class Renderer extends Context.Service<
	Renderer,
	ProviderInfo & {
		/** In the post's own inputs: the CapCut clips must match the approved draft's motion. */
		readonly videoVersion: number;
		readonly text: TextRenderer;
		/** In the draft's look, which never blocks an export; fails when the renderer won't load. */
		readonly textVersion: Effect.Effect<string, ShortsError>;
		/** Renders `job`. A job with no text never needs the text renderer. */
		render(job: DraftJob): Effect.Effect<void, ShortsError>;
		/** Draws `job`'s text alone over transparency. Only a renderer that draws text as a layer can. */
		renderOverlay(job: OverlayJob): Effect.Effect<void, ShortsError>;
		/** One frame, its text drawn by this renderer as the draft draws it. */
		still(job: StillJob): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/Renderer") {}

/** A font file shorts-studio ships, with its licence. Its hash is known, never read to hash it. */
export interface ShippedFont extends FontFile {
	readonly bytes: number;
	readonly licence: string;
	/** The licence's full text, beside the font. */
	readonly licenceFile: string;
}

/** The fonts shorts-studio ships (Inter, Noto Color Emoji): on disk, or inside a release binary. */
export class ShippedFonts extends Context.Service<
	ShippedFonts,
	{
		readonly fonts: ReadonlyArray<ShippedFont>;
		/** Shipped files that are missing or damaged, left out of `fonts`: reinstalling fixes them. */
		readonly problems: ReadonlyArray<string>;
	}
>()("shorts-studio/ShippedFonts") {}

/** A photo, and where to crop it: the point (0–1 across and down) the crop keeps in view. */
export interface PicturePhoto {
	readonly bytes: Uint8Array;
	readonly position: { readonly x: number; readonly y: number };
}

/** A picture to draw from a layout: the look, its fonts, the text for each box and a size. */
export interface PictureJob {
	readonly layout: Layout;
	readonly look: ResolvedLook;
	readonly fonts: TextFonts;
	readonly text: { readonly [Role in BoxRole]?: string };
	readonly size: { readonly width: number; readonly height: number };
	/** The photo behind the text, when the layout has one; a grey placeholder without. */
	readonly photo?: PicturePhoto;
}

/** How one box's text fits: the lines it took, and how far past its most lines it went. */
export interface BoxFit {
	readonly role: BoxRole;
	readonly lines: number;
	/** Pixels past the box's most lines; 0 when it fits. */
	readonly overflow: number;
}

/** Pictures laid out in a grid, each labelled below: a preview's sheet of beats. */
export interface SheetJob {
	readonly cells: ReadonlyArray<{ readonly picture: Uint8Array; readonly label: string }>;
	readonly grid: SheetGrid;
	/** The labels are drawn in the captions' fonts. */
	readonly fonts: TextFonts;
}

/** Draws pictures from layouts (carousel slides, covers, previews) and measures their text. */
export class LayoutDrawer extends Context.Service<
	LayoutDrawer,
	{
		/** Changes when the same job would draw other pixels: part of a carousel's look. */
		readonly version: string;
		measure(job: PictureJob): Effect.Effect<ReadonlyArray<BoxFit>, ShortsError>;
		/** A PNG. */
		draw(job: PictureJob): Effect.Effect<Uint8Array, ShortsError>;
		/** A PNG of the photo alone, cropped to `size`: no scrim, no text. */
		drawPhoto(
			photo: PicturePhoto,
			size: PictureJob["size"],
		): Effect.Effect<Uint8Array, ShortsError>;
		/** A JPEG of `job`'s cells in their grid, with their labels. */
		sheet(job: SheetJob): Effect.Effect<Uint8Array, ShortsError>;
		/** The letters of `text` no file in `role`'s chain has, each once. */
		missingLetters(
			text: string,
			fonts: TextFonts,
			role: FontRole,
		): Effect.Effect<ReadonlyArray<string>, ShortsError>;
	}
>()("shorts-studio/LayoutDrawer") {}

/** One font file a download brought: its bytes, read by the use case before it's kept. */
export interface DownloadedFont {
	readonly weight: number;
	readonly italic: boolean;
	readonly bytes: Uint8Array;
}

/** Downloads a font family's files. Free and keyless, but it's a download: CLI-only. */
export class FontDownloader extends Context.Service<
	FontDownloader,
	ProviderInfo & {
		/**
		 * Every asked weight of `family`, upright and italic where it has them, or a failure: a
		 * family it doesn't have is `not-found`, and nothing comes back half.
		 */
		download(
			family: string,
			weights: ReadonlyArray<number>,
		): Effect.Effect<ReadonlyArray<DownloadedFont>, ShortsError>;
	}
>()("shorts-studio/FontDownloader") {}

/**
 * CapCut desktop on this machine, only looked at: never started, and nothing of it changed. A
 * CapCut project is written for one version of it, so `capcut export --project` warns when the
 * installed one differs.
 */
export class CapcutApp extends Context.Service<
	CapcutApp,
	{
		/**
		 * The installed version as CapCut writes it in its projects (`10.0.0-beta5`), or undefined
		 * when none is found here, or on a system where it can't be read.
		 */
		version(): Effect.Effect<string | undefined>;
		/** The folder CapCut keeps its projects in, or undefined on a system it doesn't run on. */
		readonly projectsDir: string | undefined;
	}
>()("shorts-studio/CapcutApp") {}
