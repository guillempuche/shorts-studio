import type { DraftHints, World } from "./manifest/world-file.ts"; // Worlds: a named look for a post's pictures, apart from its brand. A world is a file in the data
// folder's `worlds/<name>.json`, with its reference pictures in `worlds/<name>/`; a beat uses its
// own world, else its post's, and the post's is fixed when it's created.

/** The most reference pictures a world keeps; they go with every beat in it. */
export const MAX_PICTURES_PER_WORLD = 4;

/** The phrases a world asks images to leave out, as words for a prompt: "no text, no logos". */
export const avoidPhrase = (avoid: ReadonlyArray<string>): string =>
	avoid.map((item) => `no ${item.trim()}`).join(", ");

/** A world's draft hints, or undefined when it has none: an empty `draft` renders as none. */
export const hintsOfWorld = (world: World): DraftHints | undefined =>
	world.draft === undefined || Object.keys(world.draft).length === 0 ? undefined : world.draft;
