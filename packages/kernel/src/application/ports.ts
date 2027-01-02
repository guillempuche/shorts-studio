// The jobs the use cases hand to the outside world. Each port is an Effect service; each
// provider (FAL, Together, ffmpeg, yt-dlp, or one a fork adds) is a layer that implements one or
// more of them. Settings choose the layer, so a use case never names a provider.

import { Context, type Effect } from "effect";
import type { ErrorCode, ShortsError } from "../domain/errors.ts";
import type { KeySpec } from "./run-context.ts";

/** One row of `doctor`: a tool or key, whether it works, and how to fix it. */
export interface Check {
	readonly name: string;
	readonly status: "ok" | "warn" | "fail";
	readonly detail: string;
	readonly fix?: string;
	/** The code a command fails with because of this; `doctor` gives a tool row `missing-tool`. */
	readonly code?: ErrorCode;
}

/** What every provider says about itself, for records and for `doctor`. */
export interface ProviderInfo {
	readonly provider: string;
	/** The API keys it needs; `doctor` checks only the keys of providers in use. */
	readonly keys: ReadonlyArray<KeySpec>;
	/** Tool and connection checks for `doctor`, beyond the keys. */
	readonly checks: Effect.Effect<ReadonlyArray<Check>>;
}

/** A paid request on a provider's queue, saved before waiting so a cut-short run picks it up again. */
export interface QueuedRequest {
	readonly requestId: string;
	readonly statusUrl: string;
	readonly responseUrl: string;
}

/** Pieces of speech and the silences between them, joined into one file. Takes absolute paths. */
export interface AudioJoin {
	readonly parts: ReadonlyArray<{ readonly file: string } | { readonly silenceSec: number }>;
	/** An .m4a file. */
	readonly output: string;
	/** The loudness it's set to, in LUFS. */
	readonly lufs: number;
}

/** How loud a recording of speech is, and what is heard behind it. */
export interface VoiceLevel {
	/** The voice's loudness, in LUFS, whatever knocks there are; -Infinity when too faint to measure. */
	readonly lufs: number;
	/** Its background's, heard in the pauses; -Infinity when there's none, or no pause to hear it. */
	readonly backgroundLufs: number;
}

export class MediaTools extends Context.Service<
	MediaTools,
	ProviderInfo & {
		/** How long `file` is, in seconds. */
		duration(file: string): Effect.Effect<number, ShortsError>;
		/** How many audio tracks `file` has, or undefined when it isn't audio or video at all. */
		audioStreams(file: string): Effect.Effect<number | undefined, ShortsError>;
		/** The loudest point of `file`'s audio, in dBFS: 0 at full scale, about −91 for silence. */
		peakDb(file: string): Effect.Effect<number, ShortsError>;
		/** How loud the speech in `file` is. */
		voiceLevel(file: string): Effect.Effect<VoiceLevel, ShortsError>;
		/**
		 * Converts any audio or video file to AAC audio in an .m4a file, louder by `raiseDb` when
		 * given, with its peaks held. No sound in it moves against another. Takes absolute paths.
		 */
		extractAudio(input: string, output: string, raiseDb?: number): Effect.Effect<void, ShortsError>;
		/** Copies the audio as is, without encoding it again. Paths are relative to `cwd`. */
		copyAudio(cwd: string, input: string, output: string): Effect.Effect<void, ShortsError>;
		/** Joins audio files and silences into one AAC file at one loudness. */
		joinAudio(job: AudioJoin): Effect.Effect<void, ShortsError>;
		/** Plays `file` on this machine's speakers until it ends. */
		play(file: string): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/MediaTools") {}
