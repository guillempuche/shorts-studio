// Characters seeded in the data folder, as `character add` leaves them. Only tests import this file.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashBytes } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { characterFolder, pictureFileName } from "@shorts-studio/manifest";

/** A small JPEG-shaped picture whose bytes differ by `label`. */
export const fakeJpeg = (label: string): Uint8Array =>
	Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(label));

/** Gives character `name` one picture per label, as `character add` keeps them; their hashes. */
export const seedCharacter = (
	ctx: Context,
	name: string,
	...labels: ReadonlyArray<string>
): ReadonlyArray<string> => {
	const folder = characterFolder(ctx, name);
	mkdirSync(folder, { recursive: true });
	return labels.map((label) => {
		const bytes = fakeJpeg(label);
		const hash = hashBytes(bytes);
		writeFileSync(join(folder, pictureFileName(hash)), bytes);
		return hash;
	});
};
