// The outbox folder: `outbox.dir` in config.json, or SHORTS_OUTBOX_DIR. Unset means off, so
// unlike the notes folder, no folder is not a failure.

import { isAbsolute } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { Option, Result } from "effect";

export const SET_OUTBOX =
	'Set outbox.dir in config.json, e.g. { "outbox": { "dir": "/path/to/synced/folder" } }, or SHORTS_OUTBOX_DIR, to the absolute path of an existing folder.';

/**
 * The outbox folder from the settings: none while it's unset, or `failed` when it isn't an
 * absolute path. `~` is the shell's: a program gets it as a folder literally named "~".
 */
export const outboxDirOf = (ctx: Context): Result.Result<Option.Option<string>, ShortsError> => {
	const dir = ctx.config.outbox?.dir?.trim() ?? "";
	if (dir === "") return Result.succeed(Option.none());
	if (!isAbsolute(dir)) {
		return Result.fail(
			fail(
				"failed",
				`The outbox folder "${dir}" isn't an absolute path.`,
				`${SET_OUTBOX} Write ~ out in full.`,
			),
		);
	}
	return Result.succeed(Option.some(dir));
};
