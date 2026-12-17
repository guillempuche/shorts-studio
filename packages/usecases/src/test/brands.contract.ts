// What every source of brand profiles must do, as a test suite. The file layer and the in-memory
// fake both run it, so the use-case tests' fake can't drift from the files.

import type { ShortsError } from "@shorts-studio/domain/errors";
import type { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Brands } from "../brand/ports.ts";
import type { Brand } from "../context.ts";

export interface BrandsHarness {
	/** A source holding these profiles, and the data folder they're in. */
	readonly make: (profiles: Readonly<Record<BrandName, Brand>>) => Promise<{
		readonly brands: Brands["Service"];
		readonly dataDir: string;
	}>;
}

const north: Brand = {
	imagePrompt: { suffix: "cold light" },
	look: { colours: { text: "#eeeeff" } },
};
const south: Brand = { imagePrompt: { suffix: "warm light" } };

export const brandsContract = (name: string, harness: BrandsHarness): void => {
	describe(`${name}, as brand profiles`, () => {
		it("should list no profiles when there are none", async () => {
			// GIVEN a data folder without profiles
			const { brands, dataDir } = await harness.make({});

			// WHEN they're listed
			const listed = await Effect.runPromise(brands.list(dataDir));

			// THEN there are none
			expect(listed).toEqual({ names: [], strays: [] });
		});

		it("should list profiles sorted by name", async () => {
			// GIVEN two profiles
			const { brands, dataDir } = await harness.make({ south, north });

			// WHEN they're listed
			const listed = await Effect.runPromise(brands.list(dataDir));

			// THEN both are there, in order
			expect(listed.names).toEqual(["north", "south"]);
		});

		it("should load a profile's settings with no issues", async () => {
			// GIVEN a valid profile
			const { brands, dataDir } = await harness.make({ north });

			// WHEN it's loaded
			const profile = await Effect.runPromise(brands.load(dataDir, "north"));

			// THEN it has exactly its file's settings
			expect(profile.name).toBe("north");
			expect(profile.brand).toEqual(north);
			expect(profile.issues).toEqual([]);
			expect(profile.file).toMatch(/brands[/\\]north[/\\]brand\.json$/);
		});

		it("should fail not-found for a missing profile, naming its file", async () => {
			// GIVEN only north
			const { brands, dataDir } = await harness.make({ north });

			// WHEN nort is loaded
			const error = await Effect.runPromise(Effect.flip(brands.load(dataDir, "nort")));

			// THEN it's not found, naming the file to restore
			expect((error as ShortsError).code).toBe("not-found");
			expect((error as ShortsError).message).toMatch(/brands[/\\]nort[/\\]brand\.json/);
		});
	});
};
