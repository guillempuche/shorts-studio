// The ports the posts context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { ShortsError } from "@shorts-studio/domain/errors";
import { Context, type Effect } from "effect";

/**
 * The folder of notes shorts-studio writes, one per post (`note export`), for the user's notes
 * app. It never holds the user's own notes in its place: the use case checks a note's marker
 * before writing over it.
 */
export class NotesFolder extends Context.Service<
	NotesFolder,
	{
		/** The text of `<dir>/<slug>.md`, or undefined when there's none. Fails when `dir` isn't a folder. */
		read(dir: string, slug: string): Effect.Effect<string | undefined, ShortsError>;
		/** Writes `<dir>/<slug>.md` whole, all at once, so a notes app never sees half of it. */
		write(dir: string, slug: string, text: string): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/NotesFolder") {}
