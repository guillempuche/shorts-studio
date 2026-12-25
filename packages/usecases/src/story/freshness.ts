// Whether a post's beats still match what they were planned from: the plan's input hashes, and
// story's share of the post's freshness. Part of the Freshness service (manifest/freshness.ts).

import { PLANNER_VERSION, sectionsOf } from "@shorts-studio/domain/beats";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { hashOf } from "@shorts-studio/kernel";
import type { Freshness } from "../manifest/freshness.ts";

/** What the plan is made from: the transcript for speech, the audio itself for music. */
export const planInputHash = (post: Post): string | undefined => {
	if (post.audio === undefined) return undefined;
	if (post.audio.kind === "music") return hashOf("music", post.audio.hash, PLANNER_VERSION);
	return post.transcript === undefined
		? undefined
		: hashOf("speech", post.transcript.hash, post.audio.durationSec, PLANNER_VERSION);
};

/** What a re-cut by moment of a plan cut from `planHash` records. */
export const recutInputHash = (planHash: string, beats: ReadonlyArray<Beat>): string =>
	hashOf("by-moment", planHash, sectionsOf(beats));

export const beatsOf = (post: Post): Pick<Freshness, "beats" | "recut"> => {
	const beats = post.beats;
	if (beats === undefined) return { beats: "none", recut: false };
	const plan = planInputHash(post);
	const recut = plan !== undefined && beats.inputHash === recutInputHash(plan, beats.items);
	if (beats.sourceHash !== undefined) {
		return { beats: beats.sourceHash === plan ? "current" : "stale", recut };
	}
	// Older plans: a plain plan or a re-cut of its current moments. A plan with moments next to an
	// older transcript counts too, since an edited re-cut can't be told from a stale plan then.
	const olderRecut =
		post.transcript !== undefined &&
		post.transcript.audioHash === undefined &&
		beats.items.some((b) => b.moment !== undefined);
	return {
		beats: beats.inputHash === plan || recut || olderRecut ? "current" : "stale",
		recut,
	};
};
