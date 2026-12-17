// The ports the publishing context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { ShortsError } from "@shorts-studio/domain/errors";
import { Context, type Effect } from "effect";

/** One file an outbox folder should hold: its name there, its content's hash, and its bytes. */
export interface MirroredFile {
	/** Relative to the folder; may hold a `/`, as `carousel-tiktok/slide-01.png`. */
	readonly name: string;
	readonly hash: string;
	/** An absolute path to copy, or text to write. */
	readonly from: { readonly path: string } | { readonly text: string };
}

/**
 * A folder of copies the user syncs to other devices, such as a phone (`outbox.dir`). It holds
 * only copies, so emptying it loses nothing. It only ever replaces or removes files it wrote
 * itself: a file someone else put there stays.
 */
export class Outbox extends Context.Service<
	Outbox,
	{
		/**
		 * Makes `<root>/<folder>` hold `files` among the files it wrote there, each appearing whole
		 * and all at once, and removes the ones it wrote that `files` leaves out. A file it already
		 * wrote with the same hash isn't written again, nor read. Fails when `root` isn't a folder,
		 * leaving no half-written file behind.
		 */
		mirror(
			root: string,
			folder: string,
			files: ReadonlyArray<MirroredFile>,
		): Effect.Effect<void, ShortsError>;
	}
>()("shorts-studio/Outbox") {}
