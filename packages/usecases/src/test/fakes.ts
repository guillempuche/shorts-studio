// In-memory fakes of every port, and helpers that run a use case with them, so it runs without
// keys, ffmpeg or the network. The contracts in this folder check the fakes behave like the real
// providers.

import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { VOICE } from "@shorts-studio/domain/audio/numbers";
import type { Model } from "@shorts-studio/domain/models";
import { pngChunk, pngFile } from "@shorts-studio/domain/test/image-files";
import type { Check, KeySpec } from "@shorts-studio/kernel";
import {
	type AudioJoin,
	ClipTools,
	fail,
	failBecause,
	MediaTools,
	NotSent,
	Refused,
	RequestEnded,
	RequestGone,
	RhythmFinder,
	type VoiceLevel,
} from "@shorts-studio/kernel";
import type { Transcript } from "@shorts-studio/manifest";
import { AttemptHistory } from "@shorts-studio/manifest";
import { sharedHistory } from "@shorts-studio/manifest/test";
import { Effect, Latch, Layer } from "effect";
import type { Ports } from "../app-ports.ts";
import {
	Downloader,
	type DownloadResult,
	MusicMaker,
	Transcriber,
	VoiceMaker,
} from "../audio/ports.ts";
import { Brands } from "../brand/ports.ts";
import { freshnessChecksLayer } from "../freshness-checks.ts";
import { ImageMaker, type ImageRequest } from "../images/ports.ts";
import { promptChecksLayer } from "../images/prompt-checks.ts";
import { savedRequestsLayer } from "../operations/image-requests.ts";
import { outboxSyncLayer } from "../outbox.ts";
import { postPricesLayer } from "../post-price.ts";
import { postStatusLayer } from "../post-status.ts";
import { NotesFolder } from "../posts/ports.ts";
import { Outbox } from "../publishing/ports.ts";
import {
	CapcutApp,
	ClipMaker,
	FontDownloader,
	LayoutDrawer,
	Renderer,
	ShippedFonts,
} from "../render/ports.ts";
import { Notifier } from "../review/ports.ts";
import { passkeyStatusLayer } from "../review-page/passkeys.ts";
import { fakeMusicMaker, fakeRhythmFinder, fakeVoiceMaker } from "./audio-makers.ts";
import { fakeBrands } from "./brands.ts";
import { fakeCapcutApp } from "./capcut-app.ts";
import { fakeClipMaker } from "./clip-maker.ts";
import { fakeClipTools } from "./clip-tools.ts";
import { fakeFontDownloader, fakeLayoutDrawer, sharedShippedFonts } from "./fonts.ts";
import { sharedNotes } from "./notes-folder.ts";
import { fakeNotifier } from "./notifier.ts";
import { sharedOutbox } from "./outbox.ts";
import { fakeRenderer } from "./renderer.ts";

export type FakeImageMaker = ImageMaker["Service"] & {
	/** Every paid request, in the order it was sent. */
	readonly submits: Array<{
		readonly endpoint: string;
		readonly prompt: string;
		/** Sent only to a model whose entry names a negative-prompt field. */
		readonly negativePrompt?: string | undefined;
		readonly seed: number;
		/** The reference pictures sent, as bytes. */
		readonly pictures: ReadonlyArray<Uint8Array>;
	}>;
	/**
	 * How the fake answers, read on every call. `result` answers with the image; with the image
	 * flagged by a safety checker; never, so a run can be interrupted while it waits; by ending
	 * the request, as a provider that gave up would (nothing billed); or as gone (over, maybe
	 * billed). `submit` fails when refused (an HTTP 4xx), dropped (no answer, outcome unknown) or
	 * unreachable (never sent). When held, it waits for `letGo()`, so a run can be interrupted
	 * mid-send.
	 */
	answer:
		| "image"
		| "flagged"
		| "never"
		| "ended"
		| "gone"
		| "refused"
		| "dropped"
		| "unreachable"
		| "held";
	/** How many `result` calls were left waiting because `answer` was "never". */
	waits: number;
	/** How many `result` calls were made: a download from saved media makes none. */
	results: number;
	/** How many downloads fail next, as a dropped connection does, before they work again. */
	downloadFails: number;
	/** How many `submit` calls are waiting for `letGo()` because `answer` was "held". */
	held: number;
	/** Lets held submits answer, as a provider does after a slow reply. */
	letGo: () => void;
	/** Requests, numbered from 1 in the order sent, that the provider refuses (an HTTP 4xx or 5xx). */
	refuse: Set<number>;
	/** Requests, numbered from 1 in the order sent, whose image the safety checker flags. */
	flag: Set<number>;
	/** How long each image takes to come back, so other beats can fail while it's in flight. */
	collectDelayMs: number;
	/** Requests sent and not yet collected, and the most at any one time. */
	inFlight: number;
	maxInFlight: number;
};

/**
 * How a fake fails a paid request: refused (a 4xx, nothing billed), dropped (unknown), or
 * unreachable (never sent, nothing billed).
 */
export const paidCallFailure = (answer: "refused" | "dropped" | "unreachable") => {
	switch (answer) {
		case "refused":
			return failBecause(
				new Refused({ message: "The fake said no (HTTP 400).", fix: "Fix the request." }),
			);
		case "unreachable":
			return failBecause(
				new NotSent({ message: "connect ECONNREFUSED", fix: "Nothing was sent; tell the user." }),
			);
		default:
			return fail("provider", "The connection dropped before the fake answered.", "Run it again.");
	}
};

/** The bytes the fake returns for a request: they change with the prompt and the seed. */
export const fakeImageBytes = (prompt: string, seed: number): Uint8Array =>
	new TextEncoder().encode(`${prompt} #${seed}`);

/** A 1344×2400 PNG header holding `text`: what `image import` reads, without pixels to decode. */
export const fakePng = (text: string): Uint8Array =>
	pngFile({
		width: 1344,
		height: 2400,
		pixels: false,
		// A private chunk, kept when an import strips metadata, so two fakes differ by their text.
		before: [pngChunk("faKe", new TextEncoder().encode(text))],
	});

/** The fake's own image models, priced per image so a test's estimate is easy to read. */
export const FAKE_IMAGE_MODELS = {
	"fake-fast": {
		provider: "fake-images",
		job: "image",
		endpoint: "fake/fast",
		billedBy: "image",
		usdPerUnit: 0.01,
		priceChecked: "2026-11-01",
	},
	"fake-fine": {
		provider: "fake-images",
		job: "image",
		endpoint: "fake/fine",
		billedBy: "image",
		usdPerUnit: 0.05,
		priceChecked: "2026-11-01",
	},
	"fake-cast": {
		provider: "fake-images",
		job: "image",
		endpoint: "fake/cast",
		billedBy: "image",
		usdPerUnit: 0.02,
		priceChecked: "2026-11-01",
		reference: {
			endpoint: "fake/cast/edit",
			imageField: "image_urls",
			maxPictures: 3,
			usdPerPicture: 0.005,
		},
	},
} satisfies Record<string, Model>;

/** An image provider in memory. It only collects requests it was sent. */
export const fakeImageMaker = (
	options: { readonly keys?: ReadonlyArray<KeySpec> } = {},
): FakeImageMaker => {
	// Closed until the test lets held submits answer, as a provider does after a slow reply.
	const gate = Latch.makeUnsafe(false);
	const maker: FakeImageMaker = {
		provider: "fake-images",
		keys: options.keys ?? [],
		checks: Effect.succeed([]),
		models: FAKE_IMAGE_MODELS,
		defaultModel: "fake-fast",
		submits: [],
		answer: "image",
		waits: 0,
		results: 0,
		downloadFails: 0,
		held: 0,
		letGo: () => {
			Latch.openUnsafe(gate);
		},
		refuse: new Set(),
		flag: new Set(),
		collectDelayMs: 0,
		inFlight: 0,
		maxInFlight: 0,
		submit: (model, { prompt, negativePrompt, seed, pictures }) =>
			Effect.suspend(() => {
				if (pictures.length > 0 && model.reference === undefined) {
					return Effect.fail(
						failBecause(
							new NotSent({
								message: `${model.endpoint} takes no reference pictures.`,
								fix: "Choose a model that takes them.",
							}),
						),
					);
				}
				const endpoint =
					pictures.length > 0 ? (model.reference?.endpoint ?? model.endpoint) : model.endpoint;
				maker.submits.push({
					endpoint,
					prompt,
					...(model.negativePrompt === undefined ? {} : { negativePrompt }),
					seed,
					pictures,
				});
				if (maker.refuse.has(maker.submits.length)) return Effect.fail(paidCallFailure("refused"));
				if (
					maker.answer === "refused" ||
					maker.answer === "dropped" ||
					maker.answer === "unreachable"
				) {
					return Effect.fail(paidCallFailure(maker.answer));
				}
				// Counted only once the provider has taken it: a refused or lost request is never collected.
				maker.inFlight++;
				maker.maxInFlight = Math.max(maker.maxInFlight, maker.inFlight);
				const requestId = `req-${maker.submits.length}`;
				const request: ImageRequest = {
					requestId,
					statusUrl: `memory://${requestId}/status`,
					responseUrl: `memory://${requestId}`,
				};
				if (maker.answer === "held") {
					maker.held++;
					return gate.await.pipe(Effect.as(request));
				}
				return Effect.succeed(request);
			}),
		result: (request) =>
			Effect.sleep(maker.collectDelayMs).pipe(
				Effect.andThen(resultNow(request)),
				Effect.ensuring(Effect.sync(() => maker.inFlight--)),
			),
		download: (media) =>
			Effect.suspend(() => {
				const requestNumber = Number(media.url.slice("memory://req-".length).split("/")[0]);
				const sent = maker.submits[requestNumber - 1];
				if (sent === undefined) {
					return Effect.fail(fail("provider", `No image at ${media.url}.`, "Submit it."));
				}
				if (maker.downloadFails > 0) {
					maker.downloadFails--;
					return Effect.fail(fail("provider", "The download dropped.", "Run it again."));
				}
				return Effect.succeed(fakeImageBytes(sent.prompt, sent.seed));
			}),
	};
	const resultNow = (request: ImageRequest) =>
		Effect.suspend(() => {
			maker.results++;
			const requestNumber = Number(request.requestId.slice("req-".length));
			const sent = maker.submits[requestNumber - 1];
			if (sent === undefined) {
				return Effect.fail(fail("provider", `No request ${request.requestId}.`, "Submit it."));
			}

			switch (maker.answer) {
				case "never":
					maker.waits++;
					return Effect.never;
				case "ended":
					return Effect.fail(
						failBecause(
							new RequestEnded({
								message: `Request ${request.requestId} failed.`,
								fix: "Submit a new request.",
							}),
						),
					);
				case "gone":
					return Effect.fail(
						failBecause(
							new RequestGone({
								message: `Request ${request.requestId} expired.`,
								fix: "A new request pays again.",
							}),
						),
					);
				default:
					return Effect.succeed({
						url: `memory://${request.requestId}/image`,
						flagged: maker.answer === "flagged" || maker.flag.has(requestNumber),
					});
			}
		});
	return maker;
};

export type FakeMediaTools = MediaTools["Service"] & {
	/** Every join, in order. */
	readonly joins: Array<AudioJoin>;
	/** Every file played, in order. */
	readonly played: Array<string>;
};

/**
 * Media tools in memory: every file is `durationSec` long (4 s unless set) and audio is copied
 * rather than converted; a join writes its parts' contents one after another. Every file has one
 * audio track peaking at −3 dBFS, unless `audioStreams` or `peakDb` says otherwise for its name.
 */
export const fakeMediaTools = (
	options: {
		readonly durationSec?: number;
		readonly checks?: ReadonlyArray<Check>;
		/** Audio tracks by file name; undefined for a file that isn't audio or video. */
		readonly audioStreams?: Readonly<Record<string, number | undefined>>;
		/** Peak level in dBFS by file name, before or after conversion. */
		readonly peakDb?: Readonly<Record<string, number>>;
		/** How loud speech is by file name. Loud enough and clean unless set. */
		readonly voiceLevel?: Readonly<Record<string, VoiceLevel>>;
		/** Names of files whose length can't be read. */
		readonly unreadable?: ReadonlyArray<string>;
	} = {},
): FakeMediaTools => {
	/** The value `table` gives the file's name, or `fallback`. */
	const byName = <A>(table: Readonly<Record<string, A>> | undefined, file: string, fallback: A) =>
		table !== undefined && Object.hasOwn(table, basename(file))
			? (table[basename(file)] as A)
			: fallback;
	/** A converted file keeps the level of the file it came from, and its raise. */
	const levels = new Map<string, number>();
	// An address, as ffmpeg reads one, comes down as a placeholder.
	const copy = (from: string, to: string) =>
		Effect.sync(() => {
			mkdirSync(dirname(to), { recursive: true });
			if (/^https?:/u.test(from)) writeFileSync(to, `downloaded ${from}`);
			else copyFileSync(from, to);
		});

	const joins: Array<AudioJoin> = [];
	const played: Array<string> = [];
	return {
		provider: "fake-media",
		keys: [],
		checks: Effect.succeed(options.checks ?? []),
		joins,
		played,
		duration: (file) =>
			options.unreadable?.includes(basename(file))
				? Effect.fail(
						fail("failed", `ffprobe couldn't read ${file}.`, "Check that the file is audio."),
					)
				: Effect.succeed(options.durationSec ?? 4),
		audioStreams: (file) => Effect.succeed(byName(options.audioStreams, file, 1)),
		peakDb: (file) => Effect.succeed(levels.get(file) ?? byName(options.peakDb, file, -3)),
		voiceLevel: (file) =>
			Effect.succeed(
				byName(options.voiceLevel, file, {
					lufs: VOICE.lufs,
					backgroundLufs: Number.NEGATIVE_INFINITY,
				}),
			),
		// A raise is written after the sound, so a test can read how far it went.
		extractAudio: (from, to, raiseDb = 0) =>
			copy(from, to).pipe(
				Effect.tap(() =>
					Effect.sync(() => raiseDb !== 0 && appendFileSync(to, ` raised ${raiseDb} dB`)),
				),
				Effect.tap(() =>
					Effect.sync(() => levels.set(to, byName(options.peakDb, from, -3) + raiseDb)),
				),
			),
		copyAudio: (cwd, input, output) => copy(join(cwd, input), join(cwd, output)),
		joinAudio: (job) =>
			Effect.sync(() => {
				joins.push(job);
				mkdirSync(dirname(job.output), { recursive: true });
				const pieces = job.parts.map((part) =>
					"file" in part ? readFileSync(part.file, "utf8") : `[silence ${part.silenceSec}]`,
				);
				writeFileSync(job.output, pieces.join("\n"));
			}),
		play: (file) => Effect.sync(() => void played.push(file)),
	};
};

export type FakeTranscriber = Transcriber["Service"] & {
	/** Every file sent, in order, with the endpoint of the model it was sent to. */
	readonly calls: Array<{ readonly endpoint: string; readonly file: string }>;
};

/**
 * A transcriber in memory that hears `transcript` in every file, unless `answer` says it refuses
 * every file (an HTTP 4xx), drops the connection (outcome unknown) or can't be reached.
 */
export const fakeTranscriber = (
	transcript: Transcript = {
		language: "en",
		text: "Hello there.",
		words: [
			{ text: "Hello", start: 0, end: 0.4 },
			{ text: "there.", start: 0.5, end: 0.9 },
		],
	},
	options: {
		readonly answer?: "words" | "refused" | "dropped" | "unreachable";
		readonly keys?: ReadonlyArray<KeySpec>;
	} = {},
): FakeTranscriber => {
	const transcriber: FakeTranscriber = {
		provider: "fake-transcriber",
		keys: options.keys ?? [],
		checks: Effect.succeed([]),
		models: {
			"fake-whisper": {
				provider: "fake-transcriber",
				job: "transcribe",
				endpoint: "fake/whisper",
				billedBy: "minute",
				usdPerUnit: 0.006,
				priceChecked: "2026-11-01",
			},
		},
		defaultModel: "fake-whisper",
		calls: [],
		transcribe: (model, file) =>
			Effect.suspend(() => {
				transcriber.calls.push({ endpoint: model.endpoint, file });
				const answer = options.answer ?? "words";
				return answer === "words"
					? Effect.succeed(transcript)
					: Effect.fail(paidCallFailure(answer));
			}),
	};
	return transcriber;
};

export type FakeDownloader = Downloader["Service"] & {
	/** The folder of every download asked for, in order. */
	readonly calls: Array<string>;
};

/** A downloader in memory that downloads nothing and answers `result`: done, unless set. */
export const fakeDownloader = (
	result: DownloadResult = { ok: true, errors: "" },
	/** The file each download leaves in its folder; none by default. */
	leaves?: string,
): FakeDownloader => {
	const calls: Array<string> = [];
	const answer = (job: { readonly cwd: string }) =>
		Effect.sync(() => {
			calls.push(job.cwd);
			if (leaves !== undefined) writeFileSync(join(job.cwd, leaves), "sound");
			return result;
		});
	return {
		provider: "fake-downloader",
		keys: [],
		checks: Effect.succeed([]),
		calls,
		downloadList: answer,
		downloadOne: answer,
	};
};

/** Every port, each an in-memory fake unless replaced. */
export const fakePorts = (
	services: {
		readonly transcriber?: Transcriber["Service"];
		readonly imageMaker?: ImageMaker["Service"];
		readonly clipMaker?: ClipMaker["Service"];
		readonly voiceMaker?: VoiceMaker["Service"];
		readonly musicMaker?: MusicMaker["Service"];
		readonly rhythmFinder?: RhythmFinder["Service"];
		readonly mediaTools?: MediaTools["Service"];
		readonly clipTools?: ClipTools["Service"];
		readonly renderer?: Renderer["Service"];
		readonly downloader?: Downloader["Service"];
		readonly history?: AttemptHistory["Service"];
		readonly shippedFonts?: ShippedFonts["Service"];
		readonly layoutDrawer?: LayoutDrawer["Service"];
		readonly fontDownloader?: FontDownloader["Service"];
		readonly notes?: NotesFolder["Service"];
		readonly outbox?: Outbox["Service"];
		readonly capcutApp?: CapcutApp["Service"];
		readonly brands?: Brands["Service"];
		readonly notifier?: Notifier["Service"];
	} = {},
): Layer.Layer<Ports> =>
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
					Layer.mergeAll(
						Layer.succeed(Transcriber, services.transcriber ?? fakeTranscriber()),
						Layer.succeed(ImageMaker, services.imageMaker ?? fakeImageMaker()),
						Layer.succeed(ClipMaker, services.clipMaker ?? fakeClipMaker()),
						Layer.succeed(VoiceMaker, services.voiceMaker ?? fakeVoiceMaker()),
						Layer.succeed(MusicMaker, services.musicMaker ?? fakeMusicMaker()),
						Layer.succeed(RhythmFinder, services.rhythmFinder ?? fakeRhythmFinder()),
						Layer.succeed(MediaTools, services.mediaTools ?? fakeMediaTools()),
						Layer.succeed(ClipTools, services.clipTools ?? fakeClipTools()),
						Layer.succeed(Renderer, services.renderer ?? fakeRenderer()),
						Layer.succeed(Downloader, services.downloader ?? fakeDownloader()),
						Layer.succeed(AttemptHistory, services.history ?? sharedHistory),
						Layer.succeed(ShippedFonts, services.shippedFonts ?? sharedShippedFonts),
						Layer.succeed(LayoutDrawer, services.layoutDrawer ?? fakeLayoutDrawer()),
						Layer.succeed(FontDownloader, services.fontDownloader ?? fakeFontDownloader()),
						Layer.succeed(NotesFolder, services.notes ?? sharedNotes),
						Layer.succeed(Outbox, services.outbox ?? sharedOutbox),
						Layer.succeed(CapcutApp, services.capcutApp ?? fakeCapcutApp()),
						Layer.succeed(Brands, services.brands ?? fakeBrands()),
						Layer.succeed(Notifier, services.notifier ?? fakeNotifier()),
					),
				),
			),
		),
	);

/** Runs a use case with the given ports (in-memory fakes by default). */
export const run = <A, E>(
	effect: Effect.Effect<A, E, Ports>,
	ports: Layer.Layer<Ports> = fakePorts(),
): Promise<A> => Effect.runPromise(effect.pipe(Effect.provide(ports)));

/**
 * Runs a use case that should fail and returns its error. If it succeeds instead, the test fails
 * showing what it gave, rather than a bare `[object Object]`.
 */
export const runFailure = <A, E>(
	effect: Effect.Effect<A, E, Ports>,
	ports: Layer.Layer<Ports> = fakePorts(),
): Promise<E> =>
	Effect.runPromise(
		effect.pipe(
			Effect.matchEffect({
				onFailure: Effect.succeed,
				onSuccess: (value) =>
					Effect.die(new Error(`Expected a failure, got ${JSON.stringify(value)}`)),
			}),
			Effect.provide(ports),
		),
	);
