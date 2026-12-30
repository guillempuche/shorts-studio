// A use case's surroundings for tests: a `Context` in a temporary folder with a fixed clock, and
// keys only when a test names them. Only tests import this folder.

import { join } from "node:path";
import { foldersIn, tempDir, testRunContext } from "@shorts-studio/kernel/test";
import type { CapsFrom, Context, SettingsIssue } from "../application/context.ts";

export { foldersIn, NOW, tempDir } from "@shorts-studio/kernel/test";

/** A config.json value that isn't valid, as the settings report it: the caps may be the defaults. */
export const BROKEN_CONFIG: SettingsIssue = {
	source: "/data/config.json",
	risk: "caps",
	text: 'captions.fontSize: Expected a number, got "big"',
};

/**
 * A Context in a temporary folder, or in `paths` when given. No API key is set unless `secrets`
 * names its variable. A cap `config` sets reads as set in config.json, unless `capsFrom` says
 * otherwise.
 */
export const testContext = (
	overrides: Partial<Context> & { readonly secrets?: Readonly<Record<string, string>> } = {},
): Context => {
	const { secrets = {}, ...rest } = overrides;
	const paths = rest.paths ?? foldersIn(tempDir());
	const capFrom = (cap: keyof CapsFrom) =>
		rest.config?.caps?.[cap] === undefined ? "default" : join(paths.data, "config.json");
	return {
		...testRunContext({ paths, secrets }),
		config: {},
		brand: {},
		capsFrom: {
			dailyUsd: capFrom("dailyUsd"),
			monthlyUsd: capFrom("monthlyUsd"),
			postUsd: capFrom("postUsd"),
		},
		settingsIssues: [],
		settingsWarnings: [],
		brandVariables: [],
		...rest,
	};
};
