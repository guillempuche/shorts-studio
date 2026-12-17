// CapCut desktop in memory, for use case tests.

import { Effect } from "effect";
import type { CapcutApp } from "../render/ports.ts";

/**
 * CapCut desktop as the fake sees it: installed at `version` (none when undefined), keeping its
 * projects in `projectsDir`.
 */
export const fakeCapcutApp = (
	options: { readonly version?: string; readonly projectsDir?: string } = {},
): CapcutApp["Service"] => ({
	version: () => Effect.succeed(options.version),
	projectsDir: options.projectsDir,
});
