// Which provider does each job, from the settings. A fork adds a provider by writing its layer
// and adding one line to the list for each job it does.

import type { Check } from "@shorts-studio/kernel";
import { fail } from "@shorts-studio/kernel";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import { MusicMaker, Transcriber, VoiceMaker } from "@shorts-studio/usecases/audio/ports";
import { freshnessChecksLayer } from "@shorts-studio/usecases/freshness-checks";
import { ImageMaker } from "@shorts-studio/usecases/images/ports";
import { promptChecksLayer } from "@shorts-studio/usecases/images/prompt-checks";
import { savedRequestsLayer } from "@shorts-studio/usecases/operations/image-requests";
import { outboxSyncLayer } from "@shorts-studio/usecases/outbox";
import { postPricesLayer } from "@shorts-studio/usecases/post-price";
import { postStatusLayer } from "@shorts-studio/usecases/post-status";
import { ClipMaker } from "@shorts-studio/usecases/render/ports";
import { passkeyStatusLayer } from "@shorts-studio/usecases/review-page/passkeys";
import { Effect, Layer } from "effect";
import type { HttpClient } from "effect/http";
import { aubioLayer } from "./aubio.ts";
import { brandFilesLayer } from "./brands.ts";
import { capcutAppLayer } from "./capcut-app.ts";
import { elevenLabsMusicLayer, elevenLabsVoiceLayer } from "./elevenlabs.ts";
import { type ProviderEnv, withEnv } from "./env.ts";
import { falLayer } from "./fal.ts";
import { falVideoLayer } from "./fal-video.ts";
import { ffmpegLayer, ffmpegRendererLayer } from "./ffmpeg.ts";
import { ffmpegClipLayer } from "./ffmpeg-clip.ts";
import { fishLayer } from "./fish.ts";
import { googleFontsLayer } from "./google-fonts.ts";
import { historyFilesLayer } from "./history.ts";
import type { ProviderContext } from "./node.ts";
import { notesFolderLayer } from "./notes-folder.ts";
import { notifierLayer } from "./notifier.ts";
import { outboxFolderLayer } from "./outbox-folder.ts";
import { shippedFontsLayer } from "./shipped-fonts.ts";
import { layoutDrawerLayer } from "./takumi.ts";
import { togetherLayer } from "./together.ts";
import { ytDlpLayer } from "./yt-dlp.ts";

type ProviderLayer<A> = Layer.Layer<A, never, ProviderEnv | HttpClient.HttpClient>;

const TRANSCRIBERS: Readonly<Record<string, ProviderLayer<Transcriber>>> = {
	together: togetherLayer,
};

const IMAGE_MAKERS: Readonly<Record<string, ProviderLayer<ImageMaker>>> = {
	fal: falLayer,
};

const CLIP_MAKERS: Readonly<Record<string, ProviderLayer<ClipMaker>>> = {
	fal: falVideoLayer,
};

const VOICE_MAKERS: Readonly<Record<string, ProviderLayer<VoiceMaker>>> = {
	elevenlabs: elevenLabsVoiceLayer,
	"fish-audio": fishLayer,
};

const MUSIC_MAKERS: Readonly<Record<string, ProviderLayer<MusicMaker>>> = {
	elevenlabs: elevenLabsMusicLayer,
};

/**
 * A provider the settings name but no layer offers: every call, and doctor, say how to fix it.
 * `info` is what both ports share, so a stub only adds its calls.
 */
const unknownProvider = (job: string, name: string, known: Readonly<Record<string, unknown>>) => {
	const error = fail(
		"usage",
		`No ${job} provider is called "${name}".`,
		`Set ${job}.provider in config.json to one of: ${Object.keys(known).join(", ")}.`,
	);
	const check: Check = {
		name: `${job} provider`,
		status: "fail",
		detail: error.message,
		fix: error.fix,
	};
	return {
		info: {
			provider: name,
			keys: [],
			checks: Effect.succeed([check]),
			models: {},
			defaultModel: "",
		},
		failing: Effect.fail(error),
	};
};

const transcriberLayer = (name: string): ProviderLayer<Transcriber> => {
	const layer = TRANSCRIBERS[name];
	if (layer !== undefined) return layer;
	const { info, failing } = unknownProvider("transcribe", name, TRANSCRIBERS);
	return Layer.succeed(Transcriber, { ...info, transcribe: () => failing });
};

const imageMakerLayer = (name: string): ProviderLayer<ImageMaker> => {
	const layer = IMAGE_MAKERS[name];
	if (layer !== undefined) return layer;
	const { info, failing } = unknownProvider("image", name, IMAGE_MAKERS);
	return Layer.succeed(ImageMaker, {
		...info,
		submit: () => failing,
		result: () => failing,
		download: () => failing,
	});
};

const clipMakerLayer = (name: string): ProviderLayer<ClipMaker> => {
	const layer = CLIP_MAKERS[name];
	if (layer !== undefined) return layer;
	const { info, failing } = unknownProvider("clip", name, CLIP_MAKERS);
	return Layer.succeed(ClipMaker, {
		...info,
		submit: () => failing,
		result: () => failing,
		download: () => failing,
	});
};

const voiceMakerLayer = (name: string): ProviderLayer<VoiceMaker> => {
	const layer = VOICE_MAKERS[name];
	if (layer !== undefined) return layer;
	const { info, failing } = unknownProvider("voice", name, VOICE_MAKERS);
	return Layer.succeed(VoiceMaker, {
		...info,
		search: () => failing,
		addToAccount: () => failing,
		speak: () => failing,
	});
};

const musicMakerLayer = (name: string): ProviderLayer<MusicMaker> => {
	const layer = MUSIC_MAKERS[name];
	if (layer !== undefined) return layer;
	const { info, failing } = unknownProvider("music", name, MUSIC_MAKERS);
	return Layer.succeed(MusicMaker, { ...info, compose: () => failing });
};

/** Every port, each from the provider the settings choose. */
export const providersLayer = (ctx: ProviderContext): Layer.Layer<Ports> =>
	// The services other contexts contribute (freshness, the outbox, prompt checks) read the ports,
	// so they're built on top of them, a post's status on top of its freshness, and its price on top.
	postPricesLayer.pipe(
		Layer.provideMerge(postStatusLayer),
		Layer.provideMerge(
			Layer.mergeAll(
				freshnessChecksLayer,
				outboxSyncLayer,
				passkeyStatusLayer,
				promptChecksLayer,
				savedRequestsLayer,
			).pipe(
				Layer.provideMerge(
					withEnv(
						Layer.mergeAll(
							transcriberLayer(ctx.config.transcribe?.provider ?? "together"),
							imageMakerLayer(ctx.config.image?.provider ?? "fal"),
							clipMakerLayer(ctx.config.clip?.provider ?? "fal"),
							voiceMakerLayer(ctx.config.voice?.provider ?? "elevenlabs"),
							musicMakerLayer(ctx.config.music?.provider ?? "elevenlabs"),
							aubioLayer,
							ffmpegLayer,
							ffmpegClipLayer,
							ffmpegRendererLayer,
							ytDlpLayer,
							historyFilesLayer,
							shippedFontsLayer,
							layoutDrawerLayer,
							googleFontsLayer,
							notesFolderLayer,
							outboxFolderLayer,
							capcutAppLayer,
							brandFilesLayer,
							notifierLayer,
						),
						ctx,
					),
				),
			),
		),
	);
