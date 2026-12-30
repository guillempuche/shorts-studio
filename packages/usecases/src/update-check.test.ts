import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import {
	isDueNotice,
	isStale,
	mergeUpdateState,
	newerRelease,
	readUpdateState,
	UPDATE_INTERVAL_MS,
	updateFile,
} from "./update-check.ts";

const DAY = UPDATE_INTERVAL_MS;
const NOW = Date.UTC(2026, 11, 11, 12);

describe("readUpdateState", () => {
	it("should read back what was written", () => {
		// GIVEN a state written to a cache folder that doesn't exist yet
		const file = updateFile(join(tempDir(), "cache"));
		mergeUpdateState(file, { checkedAt: NOW, latest: "2026.12.20-0" });

		// WHEN it is read
		const state = readUpdateState(file);

		// THEN it is the same state
		expect(state).toEqual({ checkedAt: NOW, latest: "2026.12.20-0" });
	});

	it("should read a missing or corrupt file as never checked", () => {
		// GIVEN no file, and a file that isn't the state
		const dir = tempDir();
		const corrupt = join(dir, "corrupt.json");
		writeFileSync(corrupt, '{"checkedAt": "yesterday"');

		// WHEN each is read
		// THEN each is empty, without throwing
		expect(readUpdateState(join(dir, "missing.json"))).toEqual({});
		expect(readUpdateState(corrupt)).toEqual({});
	});

	it("should say it didn't write, without throwing, when the cache folder can't be made", () => {
		// GIVEN a cache folder whose path runs through a file, which no user (root included) can make
		const blocker = join(tempDir(), "not-a-folder");
		writeFileSync(blocker, "");
		const file = updateFile(join(blocker, "cache"));

		// WHEN the state is written there
		const written = mergeUpdateState(file, { checkedAt: NOW });

		// THEN it reports no write, and the state reads as never checked
		expect(written).toBe(false);
		expect(readUpdateState(file)).toEqual({});
	});

	it("should keep the fields another process wrote", () => {
		// GIVEN the background check's answer already in the file
		const file = updateFile(tempDir());
		mergeUpdateState(file, { checkedAt: NOW, latest: "2026.12.20-0" });

		// WHEN a run records that it told the user, from a copy read before that answer
		mergeUpdateState(file, { notifiedAt: NOW, notifiedVersion: "2026.12.19-0" });

		// THEN the answer is still there beside the notice
		expect(readUpdateState(file)).toEqual({
			checkedAt: NOW,
			latest: "2026.12.20-0",
			notifiedAt: NOW,
			notifiedVersion: "2026.12.19-0",
		});
	});
});

describe("isStale", () => {
	it("should be stale when never checked, or checked a day ago", () => {
		// GIVEN no check, and a check a day ago
		// WHEN staleness is asked
		// THEN both are stale
		expect(isStale({}, NOW)).toBe(true);
		expect(isStale({ checkedAt: NOW - DAY }, NOW)).toBe(true);
	});

	it("should be fresh within a day", () => {
		// GIVEN a check an hour ago
		// WHEN staleness is asked
		// THEN it is fresh
		expect(isStale({ checkedAt: NOW - 3_600_000 }, NOW)).toBe(false);
	});

	it("should be stale when the check is dated in the future", () => {
		// GIVEN a clock that was set back since the check
		// WHEN staleness is asked
		// THEN it checks again rather than waiting for that date
		expect(isStale({ checkedAt: NOW + DAY }, NOW)).toBe(true);
	});
});

describe("newerRelease", () => {
	it("should name the cached release only when it is newer", () => {
		// GIVEN a cached latest release
		const state = { latest: "2026.12.20-0" };

		// WHEN it is compared with an older and with the same running version
		// THEN only the older one has an update
		expect(newerRelease(state, "2026.12.11-0")).toBe("2026.12.20-0");
		expect(newerRelease(state, "2026.12.20-0")).toBeUndefined();
		expect(newerRelease({}, "2026.12.11-0")).toBeUndefined();
	});
});

describe("isDueNotice", () => {
	it("should tell once a day about the same release", () => {
		// GIVEN a person told of a release an hour ago, and another told a day ago
		const told = { notifiedAt: NOW - 3_600_000, notifiedVersion: "2026.12.20-0" };
		const toldYesterday = { notifiedAt: NOW - DAY, notifiedVersion: "2026.12.20-0" };

		// WHEN a notice is due for that release
		// THEN only the one told yesterday hears again
		expect(isDueNotice(told, "2026.12.20-0", NOW)).toBe(false);
		expect(isDueNotice(toldYesterday, "2026.12.20-0", NOW)).toBe(true);
	});

	it("should tell at once about a release newer than the one told", () => {
		// GIVEN a person told of one release an hour ago
		const told = { notifiedAt: NOW - 3_600_000, notifiedVersion: "2026.12.20-0" };

		// WHEN a later release is out
		// THEN they hear of it now
		expect(isDueNotice(told, "2026.12.21-0", NOW)).toBe(true);
	});
});
