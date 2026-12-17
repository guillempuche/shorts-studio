// The ports the audio context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { ShortsError } from "@shorts-studio/domain/errors";
import type { Model } from "@shorts-studio/domain/models";
import type { Transcript } from "@shorts-studio/domain/post";
import { Context, type Effect } from "effect";
import type { ProviderInfo } from "../ports.ts";
import type { OwnModels } from "../spending/ports.ts";

export class Transcriber extends Context.Service<
	Transcriber,
	ProviderInfo &
		OwnModels & {
			/** Every word with its start and end. `language` undefined means detect it. */
			transcribe(
				model: Model,
				file: string,
				language: string | undefined,
			): Effect.Effect<Transcript, ShortsError>;
		}
>()("shorts-studio/Transcriber") {}

/** A voice in a provider's library, as `voice search` lists it. */
export interface FoundVoice {
	readonly voiceId: string;
	readonly name: string;
	readonly languages: ReadonlyArray<string>;
	/** How it sounds, in the provider's words: accent, age, use, mood. */
	readonly tags: ReadonlyArray<string>;
	/** A short sample to listen to. */
	readonly previewUrl: string | undefined;
	/** Its owner in a shared library, which adding it to the account needs. */
	readonly ownerId: string | undefined;
}

/** What `voice search` looks for: words, and a language the voice must speak. */
export interface VoiceQuery {
	readonly text: string | undefined;
	readonly language: string | undefined;
	readonly limit: number;
}

/** One request to a voice model: the words, the voice, and how fast against its own pace. */
export interface SpeakJob {
	readonly voiceId: string;
	readonly text: string;
	readonly speed: number;
}

export class VoiceMaker extends Context.Service<
	VoiceMaker,
	ProviderInfo &
		OwnModels & {
			/** Voices in the provider's library. Free. */
			search(query: VoiceQuery): Effect.Effect<ReadonlyArray<FoundVoice>, ShortsError>;
			/**
			 * Makes a library voice usable by the account, where the provider needs that, and gives
			 * the id to speak it with. Free, but it can take one of the account's voice slots.
			 */
			addToAccount(voice: FoundVoice, name: string): Effect.Effect<string, ShortsError>;
			/** The speech as an MP3. One paid request, answered in one go: nothing to resume. */
			speak(model: Model, job: SpeakJob): Effect.Effect<Uint8Array, ShortsError>;
		}
>()("shorts-studio/VoiceMaker") {}

/** What a music model is asked for. */
export interface ComposeJob {
	readonly prompt: string;
	/** One within the model's `music` limits. */
	readonly seconds: number;
}

export class MusicMaker extends Context.Service<
	MusicMaker,
	ProviderInfo &
		OwnModels & {
			/** The track as an MP3, without singing. One paid request, answered in one go. */
			compose(model: Model, job: ComposeJob): Effect.Effect<Uint8Array, ShortsError>;
		}
>()("shorts-studio/MusicMaker") {}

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

/** What a download run reports: whether everything came down, and the errors it printed. */
export interface DownloadResult {
	readonly ok: boolean;
	readonly errors: string;
}

export class Downloader extends Context.Service<
	Downloader,
	ProviderInfo & {
		/** The audio of every URL in `urlsFile` not yet listed in `archiveFile`, into `output`. */
		downloadList(job: {
			readonly cwd: string;
			readonly urlsFile: string;
			readonly archiveFile: string;
			readonly output: string;
		}): Effect.Effect<DownloadResult, ShortsError>;
		/** The audio of one post, into `output` (relative to `cwd`). */
		downloadOne(job: {
			readonly cwd: string;
			readonly url: string;
			readonly output: string;
		}): Effect.Effect<DownloadResult, ShortsError>;
	}
>()("shorts-studio/Downloader") {}
