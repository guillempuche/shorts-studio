import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShortsError } from "@shorts-studio/domain/errors";
import { Brands } from "@shorts-studio/usecases/brand/ports";
import { brandsContract } from "@shorts-studio/usecases/test/brands.contract";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { brandFilesLayer } from "./brands.ts";

const brands = Effect.runSync(
	Effect.gen(function* () {
		return yield* Brands;
	}).pipe(Effect.provide(brandFilesLayer)),
);

/** A new data folder with these files under `brands/`, each written as given. */
const dataDirWith = (files: Readonly<Record<string, string>>): string => {
	const dataDir = mkdtempSync(join(tmpdir(), "shorts-brands-"));
	for (const [path, text] of Object.entries(files)) {
		const file = join(dataDir, "brands", path);
		mkdirSync(join(file, ".."), { recursive: true });
		writeFileSync(file, text);
	}
	return dataDir;
};

brandsContract("brands/<name>/brand.json", {
	make: async (profiles) => ({
		brands,
		dataDir: dataDirWith(
			Object.fromEntries(
				Object.entries(profiles).map(([name, brand]) => [
					`${name}/brand.json`,
					JSON.stringify(brand),
				]),
			),
		),
	}),
});

describe("brands/<name>/brand.json", () => {
	it("should report a profile that doesn't match the Schema, naming its file", async () => {
		// GIVEN north's text size is a word
		const dataDir = dataDirWith({ "north/brand.json": '{ "look": { "textSize": "big" } }' });

		// WHEN it's loaded
		const profile = await Effect.runPromise(brands.load(dataDir, "north"));

		// THEN its defaults apply, and the issue names the file and puts the brand at risk
		expect(profile.brand).toEqual({});
		expect(profile.issues).toEqual([
			expect.objectContaining({ source: profile.file, risk: "brand" }),
		]);
	});

	it("should name a key that isn't a setting, keeping the rest of the file", async () => {
		// GIVEN north has a misspelt key beside a valid one
		const dataDir = dataDirWith({
			"north/brand.json": '{ "imagePrompt": { "sufix": "x", "suffix": "cold" } }',
		});

		// WHEN it's loaded
		const profile = await Effect.runPromise(brands.load(dataDir, "north"));

		// THEN the valid setting applies and the misspelt one is named with the closest
		expect(profile.brand.imagePrompt?.suffix).toBe("cold");
		expect(profile.issues[0]?.text).toContain("imagePrompt.suffix");
	});

	it("should ignore SHORTS_BRAND_* variables", async () => {
		// GIVEN a variable that would change brand.json's prompt style
		const dataDir = dataDirWith({ "north/brand.json": '{ "imagePrompt": { "suffix": "cold" } }' });
		process.env["SHORTS_BRAND_IMAGE_PROMPT_SUFFIX"] = "from the shell";

		try {
			// WHEN north is loaded
			const profile = await Effect.runPromise(brands.load(dataDir, "north"));

			// THEN it has its file's style
			expect(profile.brand.imagePrompt?.suffix).toBe("cold");
		} finally {
			delete process.env["SHORTS_BRAND_IMAGE_PROMPT_SUFFIX"];
		}
	});

	it("should list folders that aren't profiles apart, and never load them", async () => {
		// GIVEN a folder without brand.json, one with capitals and one named default
		const dataDir = dataDirWith({
			"empty/notes.txt": "",
			"North/brand.json": "{}",
			"default/brand.json": "{}",
		});

		// WHEN they're listed, and the capitalised one is loaded in lowercase
		const listed = await Effect.runPromise(brands.list(dataDir));
		const error = await Effect.runPromise(Effect.flip(brands.load(dataDir, "north")));

		// THEN none is a profile, each says why, and north isn't found
		expect(listed.names).toEqual([]);
		expect(listed.strays.map(({ why }) => why)).toEqual([
			"isn't a brand name: lowercase letters, digits and dashes, and not default",
			"isn't a brand name: lowercase letters, digits and dashes, and not default",
			"has no brand.json",
		]);
		expect((error as ShortsError).code).toBe("not-found");
	});

	it("should leave out an entry that can't be read, still loading the other profiles", async () => {
		// GIVEN north, and a symlink to a folder that was removed
		const dataDir = dataDirWith({ "north/brand.json": "{}" });
		symlinkSync(join(dataDir, "gone"), join(dataDir, "brands", "old"));

		// WHEN the profiles are listed and north is loaded
		const listed = await Effect.runPromise(brands.list(dataDir));
		const north = await Effect.runPromise(brands.load(dataDir, "north"));

		// THEN north is there, and the broken entry is named apart
		expect(listed.names).toEqual(["north"]);
		expect(listed.strays).toEqual([
			{ folder: join(dataDir, "brands", "old"), why: "can't be read" },
		]);
		expect(north.name).toBe("north");
	});
});
