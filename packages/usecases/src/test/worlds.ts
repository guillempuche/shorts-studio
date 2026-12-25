// Worlds seeded in the data folder, as `world add` leaves them. Only tests import this file.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashBytes } from "@shorts-studio/kernel";
import { pictureFileName } from "../characters.ts";
import type { Context } from "../context.ts";
import { worldFile, worldPicturesFolder, worldsFolder } from "../world-files.ts";
import { fakeJpeg } from "./characters.ts";

/** Writes `worlds/<name>.json` as given, even when it isn't a valid world: a hand-edited file. */
export const seedWorld = (ctx: Context, name: string, world: Readonly<Record<string, unknown>>) => {
	mkdirSync(worldsFolder(ctx), { recursive: true });
	writeFileSync(worldFile(ctx, name), `${JSON.stringify(world)}\n`);
};

/** Gives world `name` one picture per label, as `world add --refs` keeps them; their hashes. */
export const seedWorldPictures = (
	ctx: Context,
	name: string,
	...labels: ReadonlyArray<string>
): ReadonlyArray<string> => {
	const folder = worldPicturesFolder(ctx, name);
	mkdirSync(folder, { recursive: true });
	return labels.map((label) => {
		const bytes = fakeJpeg(label);
		const hash = hashBytes(bytes);
		writeFileSync(join(folder, pictureFileName(hash)), bytes);
		return hash;
	});
};
