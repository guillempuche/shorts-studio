// What each job's provider offers: images, transcription, clips, voices and music, each from its
// own context's port. Only the app knows every context, so `doctor` asks here.

import { Effect } from "effect";
import { MusicMaker, Transcriber, VoiceMaker } from "./audio/ports.ts";
import { ImageMaker } from "./images/ports.ts";
import { ClipMaker } from "./render/ports.ts";

/** Each paid job with the provider in use for it. */
export const jobOffers = Effect.gen(function* () {
	return [
		{ job: "image" as const, offer: yield* ImageMaker },
		{ job: "transcribe" as const, offer: yield* Transcriber },
		{ job: "clip" as const, offer: yield* ClipMaker },
		{ job: "voice" as const, offer: yield* VoiceMaker },
		{ job: "music" as const, offer: yield* MusicMaker },
	];
});
