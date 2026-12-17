// The ports the brand context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { ShortsError } from "@shorts-studio/domain/errors";
import type { BrandName } from "@shorts-studio/domain/manifest/brand-name";
import { Context, type Effect } from "effect";
import type { Brand, SettingsIssue } from "../context.ts";

/** A brand profile as read from `brands/<name>/brand.json`. */
export interface BrandProfile {
	readonly name: BrandName;
	readonly file: string;
	/** Its settings; any that can't be used are left at their defaults, as in brand.json. */
	readonly brand: Brand;
	/** What's wrong in the file, each naming it. The rest of the file still applies. */
	readonly issues: ReadonlyArray<SettingsIssue>;
}

/** A folder in `brands/` that isn't a profile, and why, for `brand list` and doctor. */
export interface StrayBrandFolder {
	readonly folder: string;
	readonly why: string;
}

/**
 * The brand profiles beside the data folder's own brand.json, read on every call, so a profile
 * added or edited while an MCP server runs is used without a restart. Each is exactly its file:
 * `SHORTS_BRAND_*` variables only change brand.json.
 */
export class Brands extends Context.Service<
	Brands,
	{
		/** The profiles in `<dataDir>/brands/`, sorted by name, and the folders there that aren't one. */
		list(dataDir: string): Effect.Effect<
			{
				readonly names: ReadonlyArray<BrandName>;
				readonly strays: ReadonlyArray<StrayBrandFolder>;
			},
			ShortsError
		>;
		/** One profile. Fails `not-found`, naming the closest profile, when it isn't there. */
		load(dataDir: string, name: BrandName): Effect.Effect<BrandProfile, ShortsError>;
	}
>()("shorts-studio/Brands") {}
