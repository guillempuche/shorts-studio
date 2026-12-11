import { describe, expect, it } from "vitest";
import { installCommand, isNewerRelease, updateNotice, versionOfTag } from "./release.ts";

describe("isNewerRelease", () => {
	it("should be newer on a later day", () => {
		// GIVEN a release cut the next month, whose day number is smaller
		// WHEN it is compared with the running version
		const newer = isNewerRelease("2027.1.2-0", "2026.12.11-0");

		// THEN it is newer
		expect(newer).toBe(true);
	});

	it("should be newer on a later release of the same day", () => {
		// GIVEN the second release of a day
		// WHEN it is compared with the first
		const newer = isNewerRelease("2026.12.11-1", "2026.12.11-0");

		// THEN it is newer
		expect(newer).toBe(true);
	});

	it("should not be newer when equal or older", () => {
		// GIVEN the same version, and an older one
		// WHEN each is compared with the running version
		const same = isNewerRelease("2026.12.11-0", "2026.12.11-0");
		const older = isNewerRelease("2026.12.9-3", "2026.12.11-0");

		// THEN neither is newer
		expect([same, older]).toEqual([false, false]);
	});

	it("should not be newer when either version doesn't parse", () => {
		// GIVEN a tag that isn't a calendar version, and a running version from a source build
		// WHEN they are compared
		const strangeTag = isNewerRelease("nightly", "2026.12.11-0");
		const strangeCurrent = isNewerRelease("2026.12.11-0", "0.0.0");

		// THEN no update is claimed
		expect([strangeTag, strangeCurrent]).toEqual([false, false]);
	});
});

describe("versionOfTag", () => {
	it("should drop the tag's v", () => {
		// GIVEN a release tag
		// WHEN its version is read
		// THEN it is the version without the v
		expect(versionOfTag("v2026.12.8-1")).toBe("2026.12.8-1");
	});

	it("should be undefined for a tag that isn't a release", () => {
		// GIVEN text that isn't a release tag
		// WHEN its version is read
		// THEN there is none
		expect(versionOfTag("releases")).toBeUndefined();
	});
});

describe("updateNotice", () => {
	it("should name both versions and the install command for the OS", () => {
		// GIVEN a newer release on macOS
		// WHEN the notice is written
		const lines = updateNotice("2026.12.11-0", "2026.12.20-0", "darwin");

		// THEN it has two lines: the versions, then the command
		expect(lines).toEqual([
			"shorts-studio 2026.12.20-0 is out (you have 2026.12.11-0).",
			`Update: ${installCommand("darwin")}`,
		]);
		expect(lines[1]).toContain("install.sh | sh");
	});

	it("should pass a custom install folder on, quoted for the shell", () => {
		// GIVEN folders with a space and with a quote
		// WHEN the install commands are named
		const sh = installCommand("linux", "/opt/my tools");
		const quoted = installCommand("darwin", "/Users/o'neil/bin");
		const ps = installCommand("win32", "D:\\Tools\\o'neil");

		// THEN each sets SHORTS_INSTALL_DIR to the folder, quoted so the shell reads it whole
		expect(sh).toMatch(/install\.sh \| SHORTS_INSTALL_DIR='\/opt\/my tools' sh$/);
		expect(quoted).toContain(`SHORTS_INSTALL_DIR='/Users/o'\\''neil/bin' sh`);
		expect(ps).toMatch(
			/^\$env:SHORTS_INSTALL_DIR = 'D:\\Tools\\o''neil'; irm .*install\.ps1 \| iex$/,
		);
	});

	it("should give the PowerShell command on Windows", () => {
		// GIVEN Windows
		// WHEN the install command is named
		// THEN it is the PowerShell one
		expect(installCommand("win32")).toMatch(/^irm .*install\.ps1 \| iex$/);
	});
});
