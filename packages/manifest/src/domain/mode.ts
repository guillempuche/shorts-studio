// How a person works with shorts-studio: storyteller, creator or explorer. A mode chooses words,
// defaults and the next step suggested, never an approval, a cap or a dry run.

import { Schema } from "effect";

export const Mode = Schema.Literals(["storyteller", "creator", "explorer"]);
export type Mode = typeof Mode.Type;

/** The mode of anyone or anything that has none recorded: today's daily loop. */
export const DEFAULT_MODE: Mode = "creator";

/** A post's mode, or the person's: the recorded one, else `creator` as before modes existed. */
export const modeOf = (holder: { readonly mode?: Mode | undefined }): Mode =>
	holder.mode ?? DEFAULT_MODE;
