// A beat with an AI clip paid for and not on it yet: images and plans that would replace the beat's
// picture wait until the clip is fetched.

import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { Beat } from "@shorts-studio/domain/post";
import { Effect } from "effect";

/**
 * The refusal for a beat with an AI clip paid for and not on the beat yet: `command` would drop
 * it. Its fix finishes the clip at no cost.
 */
export const clipRequestHeld = (slug: string, beat: Beat, command: string): ShortsError =>
	fail(
		"conflict",
		`Beat ${beat.index} has an AI clip already paid for and not on the beat yet, so ${command} changed nothing.`,
		`Run ${fetchClipCommand(slug, beat.index)} first: it finishes that clip at no cost.`,
	);

/** Fails while `beat` has an AI clip paid for and not on the beat yet (`clipRequestHeld`). */
export const refuseClipRequest = (
	slug: string,
	beat: Beat,
	command: string,
): Effect.Effect<void, ShortsError> =>
	beat.clipRequest === undefined ? Effect.void : Effect.fail(clipRequestHeld(slug, beat, command));

/** The run of `clip animate` that fetches or converts a beat's saved clip request, at no cost. */
export const fetchClipCommand = (slug: string, beat: number): string =>
	`clip animate --post ${slug} --beat ${beat}`;
