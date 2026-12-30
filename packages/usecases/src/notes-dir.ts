// The notes folder `note export` writes into: `notes.dir` in config.json, or SHORTS_NOTES_DIR.
// Read here once for the command and for the next step that offers it, so a folder the command
// would refuse is never offered.

import { isAbsolute } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { Result } from "effect";

const SET_FOLDER =
	'Set notes.dir in config.json, e.g. { "notes": { "dir": "/path/to/notes" } }, or SHORTS_NOTES_DIR, to the absolute path of an existing folder.';

/** The notes folder from the settings: an absolute path, or `failed` saying how to set one. */
export const notesDirOf = (ctx: Context): Result.Result<string, ShortsError> => {
	const dir = ctx.config.notes?.dir?.trim() ?? "";
	if (dir === "") return Result.fail(fail("failed", "No notes folder is set.", SET_FOLDER));
	// `~` is the shell's: a program gets it as a folder literally named "~".
	if (!isAbsolute(dir)) {
		return Result.fail(
			fail(
				"failed",
				`The notes folder "${dir}" isn't an absolute path.`,
				`${SET_FOLDER} Write ~ out in full.`,
			),
		);
	}
	return Result.succeed(dir);
};
