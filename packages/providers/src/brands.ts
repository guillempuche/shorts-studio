// Brand profiles as files: `brands/<name>/brand.json` in the data folder, each checked like
// brand.json itself.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import { Brands, type StrayBrandFolder } from "@shorts-studio/usecases/brand/ports";
import { brandFile, brandsDir, missingBrand } from "@shorts-studio/usecases/brand-files";
import { fileStep } from "@shorts-studio/usecases/files";
import { Effect, Layer, Schema } from "effect";
import { readBrandFile } from "./node.ts";

const isBrandName = Schema.is(BrandName);

/** Whether `path` is a folder, following a symlink; undefined when it can't be looked at. */
const isFolder = (path: string): boolean | undefined => {
	try {
		return statSync(path).isDirectory();
	} catch {
		return undefined;
	}
};

/**
 * Why an entry in `brands/` isn't a profile, or undefined when it is one. One that can't be read,
 * such as a symlink to a removed folder, is only left out: the other profiles still load.
 */
const strayReason = (dataDir: string, folder: string): string | undefined => {
	const isDir = isFolder(join(brandsDir(dataDir), folder));
	if (isDir === undefined) return "can't be read";
	if (!isDir) return "isn't a folder";
	if (!isBrandName(folder)) {
		return "isn't a brand name: lowercase letters, digits and dashes, and not default";
	}
	if (!existsSync(brandFile(dataDir, folder))) return "has no brand.json";
	return undefined;
};

const listProfiles = (dataDir: string) =>
	fileStep(
		() => {
			const dir = brandsDir(dataDir);
			const names: Array<BrandName> = [];
			const strays: Array<StrayBrandFolder> = [];
			const folders = existsSync(dir)
				? readdirSync(dir).filter((entry) => !entry.startsWith("."))
				: [];
			for (const folder of folders.sort()) {
				const why = strayReason(dataDir, folder);
				if (why === undefined) names.push(folder);
				else strays.push({ folder: join(dir, folder), why });
			}
			return { names, strays };
		},
		`Check that ${brandsDir(dataDir)} can be read.`,
	);

export const brandFilesLayer = Layer.succeed(Brands, {
	list: listProfiles,
	// Looked up in the list, not by path: on a case-insensitive disk `brands/North/` would
	// otherwise load as north.
	load: (dataDir, name) =>
		Effect.gen(function* () {
			const { names } = yield* listProfiles(dataDir);
			if (!names.includes(name)) return yield* missingBrand(dataDir, name);
			const file = brandFile(dataDir, name);
			const { brand, issues } = yield* fileStep(
				() => readBrandFile(file),
				`Check that ${file} can be read.`,
			);
			return { name, file, brand, issues };
		}),
});
