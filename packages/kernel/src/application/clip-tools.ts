// Probing and converting video, and making pictures from it: plumbing that images (character
// sheets) and render (clips, slides) both use, as MediaTools is for audio files.

import { Context, type Effect } from "effect";
import type { ShortsError } from "../domain/errors.ts";
import type { ProviderInfo } from "./ports.ts";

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
		/**
		 * A 1080×1920 JPEG of an image, cropped at `focus` (fractions of the room left; the centre
		 * unless given), small enough to send inline to a clip model.
		 */
		still(
			input: string,
			output: string,
			focus?: { readonly x: number; readonly y: number },
		): Effect.Effect<void, ShortsError>;
		/**
		 * A picture as shorts-studio keeps it: a slide's, a character's reference, a HEIC photo's. Turned
		 * upright by its orientation, at most `longSide` on its long side (`SLIDE_PHOTO_MAX` unless
		 * given), PNG or JPEG by `output`'s extension, without metadata. Takes an iPhone's HEIC too.
		 * Fails with `usage` when `input` isn't a whole picture, and with `missing-tool` for a HEIC
		 * this computer can't read whole. Takes absolute paths.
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
