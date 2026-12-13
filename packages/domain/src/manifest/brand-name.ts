// The part of brand-name's schema that post.json stores, kept with the manifest so every context
// that reads a post can decode it. The rules that use it stay in brand-name.ts.

import { Schema } from "effect";

/** What the data folder's own `brand.json` is called wherever brands are listed. */
export const DEFAULT_BRAND = "default";

/**
 * Lowercase letters, digits and dashes, like a voice's name, so it is a safe folder name on every
 * file system. `default` is taken: it names the data folder's own `brand.json`.
 */
export const BrandName = Schema.String.check(
	Schema.isPattern(/^(?!default$)[a-z0-9][a-z0-9-]{0,39}$/u, {
		message:
			"a brand's name is lowercase letters, digits and dashes, such as north-studio, and not default",
	}),
).annotate({ description: "A brand profile in the data folder's brands/<name>/brand.json." });

export type BrandName = typeof BrandName.Type;
