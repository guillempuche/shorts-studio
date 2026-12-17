// The ports the manifest context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { HistoryLine } from "@shorts-studio/domain/attempts";
import type { ShortsError } from "@shorts-studio/domain/errors";
import { Context, type Effect } from "effect";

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
