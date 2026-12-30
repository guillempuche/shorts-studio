// Gives a whole test run one temporary folder, and removes it at the end with all that's left in it.
// A test helper can't do this with `afterAll`: worker processes are shared (vitest.config.ts), so a
// helper loads once per worker, and its hook would run after the first test file alone.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where `os.tmpdir()` looks: TMPDIR on macOS and Linux, TEMP and then TMP on Windows. */
const VARIABLES = ["TMPDIR", "TEMP", "TMP"];

export default (): (() => void) => {
	const folder = mkdtempSync(join(tmpdir(), "shorts-tests-"));
	// The workers start after this and inherit the environment.
	for (const name of VARIABLES) process.env[name] = folder;
	// Windows refuses to delete a file a program that's just ending still has open, for a moment.
	return () => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
};
