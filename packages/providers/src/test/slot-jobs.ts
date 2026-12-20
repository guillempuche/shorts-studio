// The jobs that hold a render slot, run through their providers as the operations run them, with
// test helpers standing in for a post: what scripts/measure-render.ts measures to size the slots.

import { groupCaptions } from "@shorts-studio/domain/captions";
import type { RenderBeat } from "@shorts-studio/domain/render/numbers";
import { ClipTools } from "@shorts-studio/usecases/clip-tools";
import { Renderer } from "@shorts-studio/usecases/render/ports";
import { foldersIn } from "@shorts-studio/usecases/test/context";
import { draftTextWith } from "@shorts-studio/usecases/test/fonts";
import { Effect } from "effect";
import { ffmpegRendererLayer } from "../ffmpeg.ts";
import { ffmpegClipLayer } from "../ffmpeg-clip.ts";
import { providerContext, providerOf } from "./context.ts";

export type SlotJob = "draft-ass" | "draft-takumi" | "overlay" | "clip-import";

export const SLOT_JOBS: ReadonlyArray<SlotJob> = [
	"draft-ass",
	"draft-takumi",
	"overlay",
	"clip-import",
];

/** A word every 0.4 s for as long as `seconds`, grouped into captions as drafts are, and a hook. */
const captionsFor = (seconds: number) => {
	const words = Array.from({ length: Math.floor(seconds / 0.4) }, (_, k) => ({
		text: `word${k}`,
		start: k * 0.4,
		end: k * 0.4 + 0.35,
	}));
	return draftTextWith({ groups: groupCaptions(words), hook: "What a draft takes" });
};

/**
 * Runs `job` in `dir`: a draft of `beats` over `audio.m4a` with captions drawn by ASS or Takumi,
 * the CapCut overlay for as long, or `clip import`'s conversion of `hlg.mp4`.
 */
export const runSlotJob = async (
	job: SlotJob,
	dir: string,
	beats: ReadonlyArray<RenderBeat>,
): Promise<void> => {
	// Outside a test there's no test to remove a temporary folder after, so it's all under `dir`.
	const paths = foldersIn(dir);
	if (job === "clip-import") {
		const tools = await providerOf(ClipTools, ffmpegClipLayer, providerContext({ paths }));
		const conversion = { input: `${dir}/hlg.mp4`, from: 0, output: `${dir}/copy.mp4` };
		await Effect.runPromise(tools.convert(conversion));
		return;
	}
	const config = { render: { text: job === "draft-ass" ? "ass" : "takumi" } } as const;
	const renderer = await providerOf(
		Renderer,
		ffmpegRendererLayer,
		providerContext({ paths, config }),
	);
	const seconds = beats.at(-1)?.end ?? 0;
	const text = captionsFor(seconds);
	const rendering =
		job === "overlay"
			? renderer.renderOverlay({
					cwd: dir,
					text,
					frames: Math.round(seconds * 30),
					output: "overlay.mov",
				})
			: renderer.render({ cwd: dir, beats, audio: "audio.m4a", text, output: `${job}.mp4` });
	await Effect.runPromise(rendering);
};
