// Clip probing and converting in memory, for use case tests.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { framesAvailable } from "@shorts-studio/domain/clip";
import { isHeic } from "@shorts-studio/domain/images/image-bytes";
import type {
	Check,
	ClipConversion,
	ClipProbe,
	ClipTools,
	PictureSize,
} from "@shorts-studio/kernel";
import { fail } from "@shorts-studio/kernel";
import type { BeatClip, Focus } from "@shorts-studio/manifest";
import { Effect } from "effect";
import { fakeVideoSeconds } from "./clip-maker.ts";

/** A portrait SDR phone clip of 10 s with sound: what every file is unless a test says otherwise. */
export const PHONE_CLIP: ClipProbe = {
	width: 1080,
	height: 1920,
	durationSec: 10,
	hasSound: true,
	colours: { kind: "sdr" },
};

/** A beat's clip as `clip import` records it: 90 frames of the user's own video, muted. */
export const beatClip = (fields: Partial<BeatClip> = {}): BeatClip => ({
	file: "clips/0123456789abcdef-f0-c1.mp4",
	hash: "c",
	sourceHash: "0123456789abcdef0123",
	source: "walk.mov",
	from: 0,
	frames: 90,
	hasSound: true,
	focus: { x: 0.5, y: 0.5 },
	sound: "mute",
	origin: "mine",
	...fields,
});

/** A generated beat image's size: what a slide's picture is unless a test says otherwise. */
export const GENERATED_IMAGE: PictureSize = { width: 1344, height: 2400 };

/** What a fake frame file holds, so a test can tell which frame of which clip it is. */
export const fakeFrame = (input: string, frame: number): string =>
	`frame ${frame} of ${basename(input)}`;

export type FakeClipTools = ClipTools["Service"] & {
	/** Every slide picture made, by its output's name. */
	readonly photos: Array<string>;
	/** Where each still sent to a clip model was cropped, in order; undefined when it wasn't said. */
	readonly stillFocuses: Array<Focus | undefined>;
	/** Every conversion, in order. */
	readonly conversions: Array<ClipConversion>;
	/** Conversions running now, and the most at any one time. */
	inFlight: number;
	maxInFlight: number;
};

/**
 * Clip tools whose working copy is the original's bytes and whose frames are what the probe's
 * length gives from the start. `probes` sets what a file is by its name (undefined: no video); a
 * fake clip maker's video is as long as it says, with no sound. Without `zscale`, HDR fails as on
 * a machine whose ffmpeg lacks it.
 */
export const fakeClipTools = (
	options: {
		readonly probes?: Readonly<Record<string, ClipProbe | undefined>>;
		readonly zscale?: boolean;
		readonly checks?: ReadonlyArray<Check>;
		/** Each conversion waits for this before it finishes, so tests can overlap them. */
		readonly until?: Promise<void>;
		/** A slide picture's size by its input's name; `GENERATED_IMAGE` otherwise. */
		readonly photoSizes?: Readonly<Record<string, PictureSize>>;
		/** The JPEG an iPhone's HEIC becomes; without one, this computer can't read any. */
		readonly heicJpeg?: Uint8Array;
	} = {},
): FakeClipTools => {
	/** A picture is a copy of its input; a file holding "broken" isn't a whole picture. */
	const photo = (input: string, output: string) =>
		Effect.gen(function* () {
			if (readFileSync(input, "utf8").includes("broken")) {
				return yield* fail("usage", `${input} isn't a whole picture.`, "Export it again.");
			}
			mkdirSync(dirname(output), { recursive: true });
			if (isHeic(readFileSync(input))) {
				if (options.heicJpeg === undefined) {
					return yield* fail("missing-tool", `${input} can't be read here.`, "Share it as JPEG.");
				}
				writeFileSync(output, options.heicJpeg);
			} else copyFileSync(input, output);
			tools.photos.push(basename(output));
			return options.photoSizes?.[basename(input)] ?? GENERATED_IMAGE;
		});
	const probeOf = (file: string): ClipProbe | undefined => {
		if (options.probes !== undefined && Object.hasOwn(options.probes, basename(file))) {
			return options.probes[basename(file)];
		}
		const aiSeconds = existsSync(file) ? fakeVideoSeconds(readFileSync(file, "utf8")) : undefined;
		return aiSeconds === undefined
			? PHONE_CLIP
			: { ...PHONE_CLIP, durationSec: aiSeconds, hasSound: false };
	};
	// Each working copy's frames, by its content, so they're still found once it's renamed.
	const made = new Map<string, number>();
	const tools: FakeClipTools = {
		provider: "fake-clips",
		keys: [],
		checks: Effect.succeed(options.checks ?? []),
		convertVersion: 1,
		photos: [],
		stillFocuses: [],
		conversions: [],
		inFlight: 0,
		maxInFlight: 0,
		probe: (file) => Effect.succeed(probeOf(file)),
		convert: (job) =>
			Effect.gen(function* () {
				const probe = probeOf(job.input);
				if (probe === undefined) return yield* fail("usage", `${job.input} has no video.`, "");
				if (probe.colours.kind === "hdr" && options.zscale === false) {
					return yield* fail("missing-tool", "No zscale here.", "Use ffmpeg-full.");
				}
				tools.conversions.push(job);
				tools.inFlight++;
				tools.maxInFlight = Math.max(tools.maxInFlight, tools.inFlight);
				yield* (
					options.until === undefined
						? Effect.void
						: Effect.promise(() => options.until as Promise<void>)
				).pipe(Effect.ensuring(Effect.sync(() => tools.inFlight--)));
				const frames = framesAvailable(probe.durationSec, job.from);
				yield* Effect.sync(() => {
					mkdirSync(dirname(job.output), { recursive: true });
					copyFileSync(job.input, job.output);
					made.set(readFileSync(job.output, "utf8"), frames);
				});
				return { frames };
			}),
		frames: (file) => Effect.sync(() => made.get(readFileSync(file, "utf8")) ?? 0),
		still: (input, output, focus) =>
			Effect.sync(() => {
				tools.stillFocuses.push(focus);
				mkdirSync(dirname(output), { recursive: true });
				copyFileSync(input, output);
			}),
		photo,
		frame: (input, frame, output) =>
			Effect.sync(() => {
				mkdirSync(dirname(output), { recursive: true });
				writeFileSync(output, fakeFrame(input, frame));
				tools.photos.push(basename(output));
				return { width: 1080, height: 1920 };
			}),
	};
	return tools;
};
