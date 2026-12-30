// Programs the scripts' tests write and run: fakes, and copies of the repository's own.

import { type SpawnSyncOptions, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	copyFileSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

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

/** Where fakes stay between runs, one file for each text: macOS checks each once per checkout. */
const KEPT = join(import.meta.dirname, "..", "..", "node_modules", ".cache", "test-programs");

const isKept = (file: string, text: string): boolean => {
	try {
		// Read, not only found: install.sh makes its download writable, and that's a link of this file.
		return readFileSync(file, "utf8") === text;
	} catch {
		return false;
	}
};

/** The one file that holds the program `text`, already checked by macOS. */
const keptProgram = (text: string): string => {
	const file = join(KEPT, createHash("sha256").update(text).digest("hex"));
	if (isKept(file, text)) return file;
	mkdirSync(KEPT, { recursive: true });
	// Moved into place whole: another worker may want the same program at the same moment.
	const own = `${file}.${process.pid}`;
	writeFileSync(own, text);
	chmodSync(own, 0o755);
	payFirstRun(own, ["--version"], {
		cwd: mkdtempSync(join(tmpdir(), "first-run-")),
		env: { PATH: "/usr/bin:/bin" },
	});
	renameSync(own, file);
	return file;
};

/**
 * Puts a fake program at `file`, as a link to the one kept with that text. Its text must be the
 * same on every run: a fake finds what differs beside itself or in the environment. To change it,
 * call this again; writing to it would change every link.
 */
export const placeProgram = (file: string, text: string): void => {
	const kept = keptProgram(text);
	mkdirSync(dirname(file), { recursive: true });
	rmSync(file, { force: true });
	try {
		linkSync(kept, file);
	} catch (error) {
		// The temporary folder can be on another disk, as on Linux with /tmp in memory.
		if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
		copyFileSync(kept, file);
	}
};
