// Where worlds live in the data folder: `worlds/<name>.json` and their pictures in `worlds/<name>/`,
// shared by the world reader and the picture checks so both look in the same place.

import { join } from "node:path";
import type { Context } from "./context.ts";

export const worldsFolder = (ctx: Context): string => join(ctx.paths.data, "worlds");

export const worldFile = (ctx: Context, name: string): string =>
	join(worldsFolder(ctx), `${name}.json`);

export const worldPicturesFolder = (ctx: Context, name: string): string =>
	join(worldsFolder(ctx), name);

/**
 * Where a repair keeps a world's broken file, named by its hash so a second mistake never
 * overwrites the first copy. The dot keeps it from being read as a world of its own.
 */
export const brokenWorldFile = (ctx: Context, name: string, hash: string): string =>
	join(worldsFolder(ctx), `${name}.broken-${hash.slice(0, 8)}.json`);
