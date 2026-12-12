// Telling the user of the installed binary that a newer release is out, without slowing any run.
//
// A run only reads the cached answer (packages/usecases/src/update-check.ts). When that answer is
// a day old, it starts its own executable again, detached, with SHORTS_UPDATE_CHECK_CHILD set:
// that copy asks GitHub, writes the answer and exits, and the run never waits for it. The notice
// is printed when a command has succeeded, so it neither mixes with progress nor follows an error.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { updateNotice, versionOfTag } from "@shorts-studio/domain/release";
import {
	isDueNotice,
	isStale,
	mergeUpdateState,
	newerRelease,
	readUpdateState,
} from "@shorts-studio/usecases/update-check";
import { Effect, type Scope } from "effect";

/** Set on the detached copy that does the check. */
export const UPDATE_CHECK_CHILD = "SHORTS_UPDATE_CHECK_CHILD";
/** Set by the user to turn checks and notices off; the dev sandbox sets it too. */
export const NO_UPDATE_CHECK = "SHORTS_NO_UPDATE_CHECK";

/** The redirect the installers use to find the latest tag: no API, so no rate limit. */
export const LATEST_RELEASE_URL = "https://github.com/guillempuche/shorts-studio/releases/latest";
const CHECK_TIMEOUT_MS = 5000;

/**
 * Whether this run checks for updates: only the installed binary, outside CI, unless turned off.
 * Source, Nix and sandbox runs never do.
 */
export const updatesOn = (env: NodeJS.ProcessEnv, compiledBinary: boolean): boolean =>
	compiledBinary && !env[NO_UPDATE_CHECK] && !env["CI"];

/**
 * Starts the background check when the cached answer is stale. `checkedAt` is saved first, so
 * runs started in parallel don't all check, and when it can't be saved no check starts: a cache
 * folder that can't be written would otherwise read as stale on every run. Returns whether it
 * started one.
 */
export const startCheckIfStale = (file: string, now: number, startCheck: () => void): boolean => {
	if (!isStale(readUpdateState(file), now)) return false;
	if (!mergeUpdateState(file, { checkedAt: now })) return false;
	startCheck();
	return true;
};

const RECHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * For a run that lasts, such as `mcp serve`: looks again every hour, so an agent's doctor learns
 * of a release that came out after the server started. A plain interval, `unref`'d, because a
 * pending timer would keep the process alive; closing the scope clears it. It's an effect to run
 * before `Layer.launch`, not a layer to merge in: the stdio server stops on end of input by
 * interrupting the fiber that built it, and `Layer.merge` builds each layer on a fiber of its own.
 */
export const recheckWhileRunning = (
	file: string,
	startCheck: () => void,
	everyMs: number = RECHECK_EVERY_MS,
): Effect.Effect<void, never, Scope.Scope> =>
	Effect.acquireRelease(
		Effect.sync(() =>
			setInterval(() => startCheckIfStale(file, Date.now(), startCheck), everyMs).unref(),
		),
		(interval) => Effect.sync(() => clearInterval(interval)),
	).pipe(Effect.asVoid);

/**
 * Starts this executable again as the detached check. It isn't a child the run waits for or
 * stops (as runProcess's are): it must outlive the run, with no terminal and no window.
 */
export const startDetachedCheck = (): void => {
	try {
		spawn(process.execPath, [], {
			detached: true,
			stdio: "ignore",
			windowsHide: true,
			env: { ...process.env, [UPDATE_CHECK_CHILD]: "1" },
		}).unref();
	} catch {
		// A machine that won't start it learns of releases another day.
	}
};

/** The latest release's version, from where the redirect points, or undefined. Never rejects. */
export const latestRelease = async (
	fetcher: typeof fetch,
	url: string = LATEST_RELEASE_URL,
	timeoutMs: number = CHECK_TIMEOUT_MS,
): Promise<string | undefined> => {
	try {
		const response = await fetcher(url, {
			method: "HEAD",
			redirect: "manual",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const tag = response.headers.get("location")?.split("/tag/")[1];
		return tag === undefined ? undefined : versionOfTag(decodeURIComponent(tag));
	} catch {
		return undefined;
	}
};

/** The detached check: asks GitHub and records the answer, keeping the last known one on failure. */
export const runCheck = async (
	file: string,
	fetcher: typeof fetch,
	now: () => number,
	url?: string,
): Promise<void> => {
	const latest = await latestRelease(fetcher, url);
	mergeUpdateState(file, { checkedAt: now(), ...(latest === undefined ? {} : { latest }) });
};

/**
 * The folder the binary at `execPath` was installed in, or undefined when it's the installer's
 * default (`~/.local/bin`, or `%LOCALAPPDATA%\Programs\shorts-studio` on Windows), so the update
 * command only names a folder when it has to.
 */
export const installDirOf = (
	execPath: string,
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
	home: string = homedir(),
): string | undefined => {
	// The target OS's own paths, so this reads a Windows path right on any machine (and in tests).
	const path = platform === "win32" ? win32 : posix;
	const dir = path.dirname(path.resolve(execPath));
	const defaultDir =
		platform === "win32"
			? path.join(
					env["LOCALAPPDATA"] || path.join(home, "AppData", "Local"),
					"Programs",
					"shorts-studio",
				)
			: path.join(home, ".local", "bin");
	// Windows paths ignore case, and the installer may have written it either way.
	const isDefaultDir =
		platform === "win32" ? dir.toLowerCase() === defaultDir.toLowerCase() : dir === defaultDir;
	return isDefaultDir ? undefined : dir;
};

/** What the end of a run knows when it decides whether to tell. */
export interface NoticeMoment {
	readonly file: string;
	readonly current: string;
	readonly now: number;
	readonly succeeded: boolean;
	/** `--json`, a stderr that isn't a terminal, or `mcp serve`: a program reads, not a person. */
	readonly programReads: boolean;
	readonly platform: NodeJS.Platform;
	/** Where the binary was installed, when not the default; the update command names it. */
	readonly installDir?: string | undefined;
	readonly write: (text: string) => void;
}

/** Prints the notice when it's due, after a successful command for a person, and records it. */
export const noticeAtExit = (moment: NoticeMoment): void => {
	if (!moment.succeeded || moment.programReads) return;
	// Read at the end, so an answer the background check wrote during the run counts.
	const state = readUpdateState(moment.file);
	const latest = newerRelease(state, moment.current);
	if (latest === undefined || !isDueNotice(state, latest, moment.now)) return;
	const lines = updateNotice(moment.current, latest, moment.platform, moment.installDir);
	moment.write(`\n${lines.join("\n")}\n`);
	mergeUpdateState(moment.file, { notifiedAt: moment.now, notifiedVersion: latest });
};
