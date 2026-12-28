// Programs the scripts' tests write and run: fakes, and copies of the repository's own.

import { type SpawnSyncOptions, spawnSync } from "node:child_process";

/**
 * Runs a program a test file has just written, so no test waits for macOS to check it. macOS checks
 * each new executable the first time it runs, one at a time for the whole machine: about 0.4 s, and
 * seconds when others wait too. A copy is checked again, a link isn't. So a test file writes each
 * program once, on import, and calls this before any test starts its clock.
 */
export const payFirstRun = (
	file: string,
	args: ReadonlyArray<string> = [],
	options: SpawnSyncOptions = {},
): void => {
	const { error } = spawnSync(file, args, options);
	if (error) throw error;
};
