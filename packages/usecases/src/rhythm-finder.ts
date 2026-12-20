// Finding the beat of music: plumbing that story (cutting beats on it) and audio both use, as
// MediaTools is for audio files.

import type { ShortsError } from "@shorts-studio/domain/errors";
import { Context, type Effect } from "effect";
import type { ProviderInfo } from "./ports.ts";

/** Finds the beat of music, to cut a post's beats on it. */
export class RhythmFinder extends Context.Service<
	RhythmFinder,
	ProviderInfo & {
		/**
		 * When each musical beat of `file` falls, in seconds; undefined when no detector is installed
		 * or it couldn't read the file.
		 */
		beats(file: string): Effect.Effect<ReadonlyArray<number> | undefined, ShortsError>;
	}
>()("shorts-studio/RhythmFinder") {}
