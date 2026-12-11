import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	mergeUpdateState,
	readUpdateState,
	UPDATE_INTERVAL_MS,
	type UpdateState,
} from "@shorts-studio/usecases/update-check";
import { Effect } from "effect";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
	installDirOf,
	latestRelease,
	type NoticeMoment,
	noticeAtExit,
	recheckWhileRunning,
	runCheck,
	startCheckIfStale,
	updatesOn,
} from "./update-notice.ts";

const NOW = Date.UTC(2026, 11, 11, 12);
const CURRENT = "2026.12.11-0";

const stateFile = (state?: UpdateState): string => {
	const file = join(mkdtempSync(join(tmpdir(), "shorts-update-")), "update-check.json");
	if (state !== undefined) mergeUpdateState(file, state);
	return file;
};

const servers: Array<Server> = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.close();
});

/** A local stand-in for GitHub's releases/latest, answering with `respond`. */
const fakeGitHub = async (
	respond: (res: import("node:http").ServerResponse) => void,
): Promise<string> => {
	const server = createServer((_req, res) => respond(res));
	servers.push(server);
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases/latest`;
};

describe("updatesOn", () => {
	it("should check only on the installed binary, outside CI, unless turned off", () => {
		// GIVEN the binary, a source run, the binary in CI, and the binary turned off
		// WHEN each is asked whether it checks
		// THEN only the plain binary does
		expect(updatesOn({}, true)).toBe(true);
		expect(updatesOn({}, false)).toBe(false);
		expect(updatesOn({ CI: "true" }, true)).toBe(false);
		expect(updatesOn({ SHORTS_NO_UPDATE_CHECK: "1" }, true)).toBe(false);
	});
});

describe("startCheckIfStale", () => {
	it("should start no check when the answer is fresh", () => {
		// GIVEN an answer from an hour ago
		const file = stateFile({ checkedAt: NOW - 3_600_000, latest: CURRENT });
		let started = 0;

		// WHEN a run starts
		startCheckIfStale(file, NOW, () => started++);

		// THEN no check is started
		expect(started).toBe(0);
	});

	it("should start one check when stale, and none from a run right after", () => {
		// GIVEN an answer a day old
		const file = stateFile({ checkedAt: NOW - UPDATE_INTERVAL_MS, latest: CURRENT });
		let started = 0;

		// WHEN two runs start one after the other
		startCheckIfStale(file, NOW, () => started++);
		startCheckIfStale(file, NOW + 1, () => started++);

		// THEN only the first starts a check, and the file says when, keeping the last answer
		expect(started).toBe(1);
		expect(readUpdateState(file)).toEqual({ checkedAt: NOW, latest: CURRENT });
	});

	it("should start no check when it can't record one, so a locked cache doesn't check every run", () => {
		// GIVEN a cache folder that can't be made, since its path runs through a file
		const blocker = join(mkdtempSync(join(tmpdir(), "shorts-update-")), "file");
		writeFileSync(blocker, "");
		const file = join(blocker, "update-check.json");
		let started = 0;

		// WHEN three runs start
		for (const offset of [0, 1, 2]) startCheckIfStale(file, NOW + offset, () => started++);

		// THEN none starts a check
		expect(started).toBe(0);
	});
});

describe("recheckWhileRunning", () => {
	it("should look again each hour while it runs, and stop with its scope", async () => {
		// GIVEN a server started with an answer that goes stale a day later
		vi.useFakeTimers({ now: 1, toFake: ["setInterval", "clearInterval", "Date"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const file = stateFile({ checkedAt: 0, latest: CURRENT });
		let started = 0;
		const HOUR = 3_600_000;

		// WHEN it runs for 25 hours, then its scope closes and two more days pass
		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					yield* recheckWhileRunning(file, () => started++, HOUR);
					vi.advanceTimersByTime(HOUR);
					expect(started).toBe(0);
					vi.advanceTimersByTime(24 * HOUR);
				}),
			),
		);
		vi.advanceTimersByTime(48 * HOUR);

		// THEN it started one check, once the answer was a day old, and none after it stopped
		expect(started).toBe(1);
	});
});

describe("latestRelease", () => {
	it("should read the version from where the redirect points", async () => {
		// GIVEN GitHub redirecting to the latest tag
		const url = await fakeGitHub((res) => {
			res.writeHead(302, {
				location: "https://github.com/guillempuche/shorts-studio/releases/tag/v2026.12.20-0",
			});
			res.end();
		});

		// WHEN the latest release is asked for
		const latest = await latestRelease(fetch, url);

		// THEN it is that tag's version
		expect(latest).toBe("2026.12.20-0");
	});

	it("should be undefined on an error or no answer, without rejecting", async () => {
		// GIVEN a server that fails, and one that never answers
		const failing = await fakeGitHub((res) => {
			res.writeHead(500);
			res.end();
		});
		const silent = await fakeGitHub(() => {});

		// WHEN the latest release is asked of each, the silent one with a short timeout
		const fromFailing = await latestRelease(fetch, failing);
		const fromSilent = await latestRelease(fetch, silent, 100);

		// THEN neither names a release
		expect([fromFailing, fromSilent]).toEqual([undefined, undefined]);
	});
});

describe("runCheck", () => {
	it("should record the latest release", async () => {
		// GIVEN GitHub naming a newer release
		const url = await fakeGitHub((res) => {
			res.writeHead(302, { location: "/guillempuche/shorts-studio/releases/tag/v2026.12.20-0" });
			res.end();
		});
		const file = stateFile();

		// WHEN the check runs
		await runCheck(file, fetch, () => NOW, url);

		// THEN the file holds the release and when it was checked
		expect(readUpdateState(file)).toEqual({ checkedAt: NOW, latest: "2026.12.20-0" });
	});

	it("should keep the last known release when the check fails", async () => {
		// GIVEN an earlier answer, and GitHub failing now
		const url = await fakeGitHub((res) => {
			res.writeHead(500);
			res.end();
		});
		const file = stateFile({ checkedAt: NOW - UPDATE_INTERVAL_MS, latest: "2026.12.20-0" });

		// WHEN the check runs
		await runCheck(file, fetch, () => NOW, url);

		// THEN the release is kept, and the time moves on so it isn't asked again today
		expect(readUpdateState(file)).toEqual({ checkedAt: NOW, latest: "2026.12.20-0" });
	});
});

describe("installDirOf", () => {
	it("should name no folder for the installer's default", () => {
		// GIVEN binaries in the default folder on macOS and on Windows, in another case
		// WHEN their install folder is asked for
		const mac = installDirOf("/Users/me/.local/bin/shorts-studio", "darwin", {}, "/Users/me");
		const windows = installDirOf(
			"C:\\Users\\me\\AppData\\Local\\Programs\\Shorts-Studio\\shorts-studio.exe",
			"win32",
			{ LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" },
		);

		// THEN neither is named
		expect([mac, windows]).toEqual([undefined, undefined]);
	});

	it("should name a folder chosen with --dir", () => {
		// GIVEN a binary installed into /opt/tools
		// WHEN its install folder is asked for
		// THEN it is that folder
		expect(installDirOf("/opt/tools/shorts-studio", "linux", {}, "/home/me")).toBe("/opt/tools");
	});
});

describe("noticeAtExit", () => {
	/** The end of a successful run for a person, with a newer release cached. */
	const moment = (overrides: Partial<NoticeMoment> = {}) => {
		const printed: Array<string> = [];
		const file = overrides.file ?? stateFile({ checkedAt: NOW, latest: "2026.12.20-0" });
		noticeAtExit({
			file,
			current: CURRENT,
			now: NOW,
			succeeded: true,
			programReads: false,
			platform: "darwin",
			write: (text) => printed.push(text),
			...overrides,
		});
		return { printed: printed.join(""), file };
	};

	it("should tell a person of the newer release and how to install it", () => {
		// GIVEN a successful run in a terminal with a newer release cached
		// WHEN it ends
		const { printed, file } = moment();

		// THEN the notice names both versions and the install command
		expect(printed).toContain("shorts-studio 2026.12.20-0 is out (you have 2026.12.11-0).");
		expect(printed).toMatch(/Update: curl .*install\.sh \| sh/);
		// AND it is recorded, so the next run today says nothing
		expect(readUpdateState(file)).toMatchObject({
			notifiedAt: NOW,
			notifiedVersion: "2026.12.20-0",
		});
		expect(moment({ file, now: NOW + 60_000 }).printed).toBe("");
	});

	it("should name a custom install folder in the update command", () => {
		// GIVEN a binary installed with --dir /opt/tools
		// WHEN a run ends with a newer release cached
		const { printed } = moment({ installDir: "/opt/tools" });

		// THEN the command installs over that copy
		expect(printed).toContain("| SHORTS_INSTALL_DIR='/opt/tools' sh");
	});

	it("should say nothing after a failure, or when a program reads", () => {
		// GIVEN a failed run, and a run whose output a program reads (--json, a pipe, mcp serve)
		// WHEN each ends
		// THEN neither prints a notice
		expect(moment({ succeeded: false }).printed).toBe("");
		expect(moment({ programReads: true }).printed).toBe("");
	});

	it("should say nothing when the running version is the latest", () => {
		// GIVEN the latest release cached is this one
		const file = stateFile({ checkedAt: NOW, latest: CURRENT });

		// WHEN a run ends
		// THEN nothing is printed
		expect(moment({ file }).printed).toBe("");
	});
});
