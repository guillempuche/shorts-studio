// In-memory brand profiles, by name, for use-case tests. Every data folder sees the same ones.

import type { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import { Effect } from "effect";
import type { Brands } from "../brand/ports.ts";
import { brandFile, missingBrand } from "../brand-files.ts";
import type { Brand, SettingsIssue } from "../context.ts";

/** A profile's settings, and optionally what's wrong in its file. */
export interface FakeProfile {
	readonly brand: Brand;
	readonly issues?: ReadonlyArray<SettingsIssue>;
}

export const fakeBrands = (
	profiles: Readonly<Record<BrandName, FakeProfile>> = {},
): Brands["Service"] => {
	const names = Object.keys(profiles).sort();
	return {
		list: () => Effect.succeed({ names, strays: [] }),
		load: (dataDir, name) => {
			const profile = profiles[name];
			return profile === undefined
				? Effect.fail(missingBrand(dataDir, name))
				: Effect.succeed({
						name,
						file: brandFile(dataDir, name),
						brand: profile.brand,
						issues: profile.issues ?? [],
					});
		},
	};
};
