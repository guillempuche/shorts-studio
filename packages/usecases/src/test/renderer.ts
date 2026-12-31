// The draft renderer in memory, for use case tests.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isClipBeat } from "@shorts-studio/domain/render/numbers";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import { fail } from "@shorts-studio/kernel";
import { Effect } from "effect";
import type { DraftJob, OverlayJob, Renderer, StillJob, TextRenderer } from "../render/ports.ts";

const hasText = (text: DraftJob["text"]): boolean =>
	text !== undefined && (text.groups.length > 0 || shownHook(text.hook) !== undefined);

export type FakeRenderer = Renderer["Service"] & {
	/** Every video asked for, in order. */
	readonly renders: Array<DraftJob>;
	/** Every text overlay asked for, in order. */
	readonly overlays: Array<OverlayJob>;
	/** Every still asked for, in order. */
	readonly stills: Array<StillJob>;
	/** What each video's audio file held when the renderer read it, after any wait. */
	readonly heard: Array<string>;
	/** Videos being rendered now, and the most at any one time. */
	inFlight: number;
	maxInFlight: number;
};

/**
 * A renderer whose video is a small JSON file of the job's beats, each with its image's or clip's
 * content, as a real render shows it: a new image or clip makes a new video. With
 * `text: "takumi"`, a job with captions fails as a machine without Takumi does, unless
 * `takumiLoads`.
 */
export const fakeRenderer = (
	options: {
		readonly text?: TextRenderer;
		readonly videoVersion?: number;
		/** With `text: "takumi"`: Takumi loads and draws, instead of failing as missing. */
		readonly takumiLoads?: boolean;
		/** Each render waits for this before it finishes, so tests can overlap them. */
		readonly until?: Promise<void>;
	} = {},
): FakeRenderer => {
	const text = options.text ?? "ass";
	const missing = fail("missing-tool", "No Takumi here.", 'Set render.text to "ass".');
	const renderer: FakeRenderer = {
		provider: "fake-renderer",
		keys: [],
		checks: Effect.succeed([]),
		videoVersion: options.videoVersion ?? 1,
		text,
		textVersion: Effect.succeed(text === "ass" ? "fake-ass-1" : "fake-takumi-1"),
		renders: [],
		overlays: [],
		stills: [],
		heard: [],
		// A still is a small JSON file of what it shows, so a test can read it back.
		still: (job) =>
			hasText(job.text) && text === "takumi" && options.takumiLoads !== true
				? Effect.fail(missing)
				: Effect.sync(() => {
						renderer.stills.push(job);
						mkdirSync(dirname(job.output), { recursive: true });
						writeFileSync(
							job.output,
							JSON.stringify({ picture: job.picture, frame: job.frame, width: job.width }),
						);
					}),
		renderOverlay: (job) =>
			text !== "takumi" || options.takumiLoads !== true
				? Effect.fail(missing)
				: Effect.sync(() => {
						renderer.overlays.push(job);
						const file = join(job.cwd, job.output);
						mkdirSync(dirname(file), { recursive: true });
						writeFileSync(file, JSON.stringify({ frames: job.frames, text: job.text }));
					}),
		inFlight: 0,
		maxInFlight: 0,
		render: (job) =>
			text === "takumi" && options.takumiLoads !== true && hasText(job.text)
				? Effect.fail(missing)
				: Effect.sync(() => {
						renderer.renders.push(job);
						renderer.inFlight++;
						renderer.maxInFlight = Math.max(renderer.maxInFlight, renderer.inFlight);
					}).pipe(
						Effect.andThen(
							options.until === undefined
								? Effect.void
								: Effect.promise(() => options.until as Promise<void>),
						),
						Effect.ensuring(Effect.sync(() => renderer.inFlight--)),
						Effect.andThen(writeRender(job)),
					),
	};
	const writeRender = (job: DraftJob) =>
		Effect.sync(() => {
			const file = join(job.cwd, job.output);
			mkdirSync(dirname(file), { recursive: true });
			const shown = (image: string) =>
				existsSync(join(job.cwd, image)) ? readFileSync(join(job.cwd, image), "utf8") : "";
			if (job.audio !== undefined) renderer.heard.push(shown(job.audio));
			writeFileSync(
				file,
				JSON.stringify(
					job.beats.map((beat) => ({
						...beat,
						shown: shown(isClipBeat(beat) ? beat.clip.file : beat.image),
					})),
				),
			);
		});
	return renderer;
};
