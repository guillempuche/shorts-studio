// What the installed binary last learned about the latest release, in one small file in the cache
// folder. Reading it is the only thing a run does at start, so it stays synchronous and never
// throws: a file that is missing, unreadable or corrupt reads as "never checked", and a write
// that fails is dropped. Either way the command runs as it would without updates.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isNewerRelease } from "@shorts-studio/domain/release";
import { Option, Schema } from "effect";

/** How often GitHub is asked, and how often a person is told: once a day. */
export const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const UpdateState = Schema.Struct({
	/** When the last check started, in ms since the epoch, whether it succeeded or not. */
	checkedAt: Schema.optionalKey(Schema.Number),
	/** The latest release's version, from the last check that got an answer. */
	latest: Schema.optionalKey(Schema.String),
	/** When a person was last told, and of which version. */
	notifiedAt: Schema.optionalKey(Schema.Number),
	notifiedVersion: Schema.optionalKey(Schema.String),
});
export type UpdateState = typeof UpdateState.Type;

const UpdateStateJson = Schema.fromJsonString(UpdateState);

/** The file in the cache folder. */
export const updateFile = (cacheDir: string): string => join(cacheDir, "update-check.json");

const decodeUpdateState = Schema.decodeUnknownOption(UpdateStateJson);

export const readUpdateState = (file: string): UpdateState => {
	try {
		return decodeUpdateState(readFileSync(file, "utf8")).pipe(Option.getOrElse(() => ({})));
	} catch {
		// Missing or unreadable.
		return {};
	}
};

/**
 * Sets `changes` in the file and keeps its other fields. It reads the file again right before
 * writing, so a field another process wrote meanwhile (the background check's answer, a run's
 * notice) isn't overwritten with an older copy. The temporary file and rename mean a reader sees
 * the old file or the new one, never half of one. Returns whether the file was written.
 */
export const mergeUpdateState = (file: string, changes: UpdateState): boolean => {
	const partial = `${file}.${process.pid}.tmp`;
	try {
		mkdirSync(join(file, ".."), { recursive: true });
		writeFileSync(partial, `${JSON.stringify({ ...readUpdateState(file), ...changes })}\n`);
		renameSync(partial, file);
		return true;
	} catch {
		// No cache folder that can be written: no notice, never a failure.
		try {
			rmSync(partial, { force: true });
		} catch {}
		return false;
	}
};

/** Whether it's time to ask GitHub again. A clock set back before `checkedAt` counts as time. */
export const isStale = (state: UpdateState, now: number): boolean =>
	state.checkedAt === undefined ||
	now - state.checkedAt >= UPDATE_INTERVAL_MS ||
	now < state.checkedAt;

/** The newer release to tell about, or undefined when the running version is the latest known. */
export const newerRelease = (state: UpdateState, current: string): string | undefined =>
	state.latest !== undefined && isNewerRelease(state.latest, current) ? state.latest : undefined;

/**
 * Whether a person should be told about `latest` now: not when they were told of it in the last
 * day. A release newer than the one they were told of is told at once, and so is any release when
 * the clock was set back before `notifiedAt`.
 */
export const isDueNotice = (state: UpdateState, latest: string, now: number): boolean =>
	state.notifiedVersion !== latest ||
	state.notifiedAt === undefined ||
	now - state.notifiedAt >= UPDATE_INTERVAL_MS ||
	now < state.notifiedAt;
