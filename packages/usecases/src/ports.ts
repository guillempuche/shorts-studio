// The jobs the use cases hand to the outside world. Each port is an Effect service; each
// provider (FAL, Together, ffmpeg, yt-dlp, or one a fork adds) is a layer that implements one or
// more of them. Settings choose the layer, so a use case never names a provider.

import type { HistoryLine } from "@shorts-studio/domain/attempts";
import type { CaptionGroup, CaptionStyle } from "@shorts-studio/domain/captions";
import type { ErrorCode, ShortsError } from "@shorts-studio/domain/errors";
import type { FontFace } from "@shorts-studio/domain/font-file";
import type { BoxRole, Layout } from "@shorts-studio/domain/layouts";
import type { FontRole, ResolvedLook } from "@shorts-studio/domain/look";
import type { Finish, Focus } from "@shorts-studio/domain/manifest/beat-media";
import type { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import type { Model } from "@shorts-studio/domain/models";
import type { Transcript } from "@shorts-studio/domain/post";
import type { SheetGrid } from "@shorts-studio/domain/preview";
import type { RenderBeat } from "@shorts-studio/domain/render/numbers";
import { Context, type Effect } from "effect";
import type { Brand, KeySpec, SettingsIssue } from "./context.ts";
import type { FreshnessChecks } from "./manifest/freshness.ts";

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

/**
 * A paid provider's own models, by name. The use case picks one, merged with config.json's
 * `models`, and hands the whole model back, so a model added in config.json needs no code.
 */
export interface OwnModels {
	readonly models: Readonly<Record<string, Model>>;
	/** The model used when neither the command nor config.json names one. */
	readonly defaultModel: string;
}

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

/** A paid request on a provider's queue, saved before waiting so a cut-short run picks it up again. */
export interface QueuedRequest {
	readonly requestId: string;
	readonly statusUrl: string;
	readonly responseUrl: string;
}

export type ImageRequest = QueuedRequest;

/**
 * Where a finished image is, and whether the provider's safety checker flagged it. It's saved with
 * the request before the download: the provider keeps a result for less time than its media.
 */
export interface ImageMedia {
	readonly url: string;
	/** False when the provider reports no flag. */
	readonly flagged: boolean;
}

/** Where a finished clip is, saved with its request before the download as an image's is. */
export interface ClipMedia {
	readonly url: string;
}

/** What an image model is asked for: the full prompt, the seed, and any reference pictures. */
export interface ImageAsk {
	readonly prompt: string;
	/** What the image must not show, for a model whose models-list entry names its field. */
	readonly negativePrompt?: string | undefined;
	readonly seed: number;
	/**
	 * Reference pictures as JPEG bytes, already read and checked against what the user approved, so
	 * nothing is read from disk once the request is paid for.
	 */
	readonly pictures: ReadonlyArray<Uint8Array>;
}

export class ImageMaker extends Context.Service<
	ImageMaker,
	ProviderInfo &
		OwnModels & {
			/**
			 * Sends one image request. With pictures, it goes to the model's reference endpoint;
			 * pictures for a model that takes none fail with reason `NotSent`, sending nothing.
			 */
			submit(model: Model, ask: ImageAsk): Effect.Effect<ImageRequest, ShortsError>;
			/**
			 * Waits for the request, then says where its image is. Fails with reason `RequestEnded`
			 * when the provider gave up on it without billing it, and `RequestGone` when it's over
			 * and may have been billed: its result expired, or the model rejected the input.
			 */
			result(request: ImageRequest): Effect.Effect<ImageMedia, ShortsError>;
			/** The image's bytes. Fails with reason `RequestGone` once the provider no longer has it. */
			download(media: ImageMedia): Effect.Effect<Uint8Array, ShortsError>;
		}
>()("shorts-studio/ImageMaker") {}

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

/** Pieces of speech and the silences between them, joined into one file. Takes absolute paths. */
export interface AudioJoin {
	readonly parts: ReadonlyArray<{ readonly file: string } | { readonly silenceSec: number }>;
	/** An .m4a file. */
	readonly output: string;
	/** The loudness it's set to, in LUFS. */
	readonly lufs: number;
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
		/** Converts any audio or video file to AAC audio in an .m4a file. Takes absolute paths. */
		extractAudio(input: string, output: string): Effect.Effect<void, ShortsError>;
		/** Copies the audio as is, without encoding it again. Paths are relative to `cwd`. */
		copyAudio(cwd: string, input: string, output: string): Effect.Effect<void, ShortsError>;
		/** Joins audio files and silences into one AAC file at one loudness. */
		joinAudio(job: AudioJoin): Effect.Effect<void, ShortsError>;
		/** Plays `file` on this machine's speakers until it ends. */
		play(file: string): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/MediaTools") {}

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

/**
 * A post's attempt history: every image and AI clip (later voice or music) it was given, and the user's
 * verdicts, only ever added to. Use cases add lines only while they hold the post's lock.
 */
export class AttemptHistory extends Context.Service<
	AttemptHistory,
	{
		/**
		 * Every line of the post in `postDir`; none before its first attempt. A line that can't be
		 * read fails, unless it's an unended last line and the caller doesn't hold the post's lock:
		 * then a writer may be halfway through it, and it's left out.
		 */
		read(
			postDir: string,
			options: { readonly locked: boolean },
		): Effect.Effect<ReadonlyArray<HistoryLine>, ShortsError>;
		append(postDir: string, lines: ReadonlyArray<HistoryLine>): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/AttemptHistory") {}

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
 * The folder of notes shorts-studio writes, one per post (`note export`), for the user's notes
 * app. It never holds the user's own notes in its place: the use case checks a note's marker
 * before writing over it.
 */
export class NotesFolder extends Context.Service<
	NotesFolder,
	{
		/** The text of `<dir>/<slug>.md`, or undefined when there's none. Fails when `dir` isn't a folder. */
		read(dir: string, slug: string): Effect.Effect<string | undefined, ShortsError>;
		/** Writes `<dir>/<slug>.md` whole, all at once, so a notes app never sees half of it. */
		write(dir: string, slug: string, text: string): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/NotesFolder") {}

/** One file an outbox folder should hold: its name there, its content's hash, and its bytes. */
export interface MirroredFile {
	/** Relative to the folder; may hold a `/`, as `carousel-tiktok/slide-01.png`. */
	readonly name: string;
	readonly hash: string;
	/** An absolute path to copy, or text to write. */
	readonly from: { readonly path: string } | { readonly text: string };
}

/**
 * A folder of copies the user syncs to other devices, such as a phone (`outbox.dir`). It holds
 * only copies, so emptying it loses nothing. It only ever replaces or removes files it wrote
 * itself: a file someone else put there stays.
 */
export class Outbox extends Context.Service<
	Outbox,
	{
		/**
		 * Makes `<root>/<folder>` hold `files` among the files it wrote there, each appearing whole
		 * and all at once, and removes the ones it wrote that `files` leaves out. A file it already
		 * wrote with the same hash isn't written again, nor read. Fails when `root` isn't a folder,
		 * leaving no half-written file behind.
		 */
		mirror(
			root: string,
			folder: string,
			files: ReadonlyArray<MirroredFile>,
		): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/Outbox") {}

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

/** A brand profile as read from `brands/<name>/brand.json`. */
export interface BrandProfile {
	readonly name: BrandName;
	readonly file: string;
	/** Its settings; any that can't be used are left at their defaults, as in brand.json. */
	readonly brand: Brand;
	/** What's wrong in the file, each naming it. The rest of the file still applies. */
	readonly issues: ReadonlyArray<SettingsIssue>;
}

/** A folder in `brands/` that isn't a profile, and why, for `brand list` and doctor. */
export interface StrayBrandFolder {
	readonly folder: string;
	readonly why: string;
}

/**
 * The brand profiles beside the data folder's own brand.json, read on every call, so a profile
 * added or edited while an MCP server runs is used without a restart. Each is exactly its file:
 * `SHORTS_BRAND_*` variables only change brand.json.
 */
export class Brands extends Context.Service<
	Brands,
	{
		/** The profiles in `<dataDir>/brands/`, sorted by name, and the folders there that aren't one. */
		list(dataDir: string): Effect.Effect<
			{
				readonly names: ReadonlyArray<BrandName>;
				readonly strays: ReadonlyArray<StrayBrandFolder>;
			},
			ShortsError
		>;
		/** One profile. Fails `not-found`, naming the closest profile, when it isn't there. */
		load(dataDir: string, name: BrandName): Effect.Effect<BrandProfile, ShortsError>;
	}
>()("shorts-studio/Brands") {}

/** Every port a use case may ask for. The CLI, MCP server and tests provide all of them. */
/**
 * Desktop notifications, the system's own: the review page tells the user when new decisions
 * wait. Best effort, so a machine without one loses only the nudge.
 */
export class Notifier extends Context.Service<
	Notifier,
	ProviderInfo & {
		/** Shows `title` and `body`; never fails, since a notification is only a courtesy. */
		notify(title: string, body: string): Effect.Effect<void>;
	}
>()("shorts-studio/Notifier") {}

export type Ports =
	| Transcriber
	| ImageMaker
	| ClipMaker
	| VoiceMaker
	| MusicMaker
	| RhythmFinder
	| MediaTools
	| ClipTools
	| Renderer
	| Downloader
	| AttemptHistory
	| ShippedFonts
	| LayoutDrawer
	| FontDownloader
	| NotesFolder
	| Outbox
	| CapcutApp
	| Brands
	| Notifier
	| FreshnessChecks;
