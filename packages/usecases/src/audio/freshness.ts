// Whether a post's transcript is of its audio as it is now: audio's share of the post's
// freshness. Part of the Freshness service (manifest/freshness.ts).

import type { Post } from "@shorts-studio/domain/post";
import { hashOf } from "@shorts-studio/kernel";
import type { Freshness } from "../manifest/freshness.ts";

export const transcriptOf = (post: Post): Freshness["transcript"] => {
	const { audio, transcript } = post;
	if (audio === undefined || audio.kind === "music" || transcript === undefined) return "none";
	if (transcript.audioHash !== undefined) {
		return transcript.audioHash === audio.hash ? "current" : "other-audio";
	}
	// Older transcripts: the language asked for isn't stored, so both it and detection are tried.
	const madeFrom = (language: string) =>
		hashOf(audio.hash, transcript.provider, transcript.model, language);
	return transcript.inputHash === madeFrom("auto") ||
		transcript.inputHash === madeFrom(transcript.language)
		? "current"
		: "other-audio";
};
