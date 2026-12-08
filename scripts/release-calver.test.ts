import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import CalVer, { nextVersion, versionDay } from "./release-calver.ts";

/** Noon, so the day is the same in every time zone the tests run in. */
const on = (year: number, month: number, date: number) => new Date(year, month - 1, date, 12);

describe("nextVersion", () => {
	it("should start the day at -0 after a version that isn't a date", () => {
		// GIVEN the last version from before release dates
		const latest = "0.2.0";

		// WHEN a release is cut on 8 December 2026
		const version = nextVersion(latest, on(2026, 12, 8));

		// THEN it's that day's first release
		expect(version).toBe("2026.12.8-0");
	});

	it("should count up the releases cut the same day", () => {
		// GIVEN releases already cut today, the tenth among them
		const day = on(2026, 12, 8);

		// WHEN the next one is cut
		const versions = [nextVersion("2026.12.8-0", day), nextVersion("2026.12.8-9", day)];

		// THEN each gets the next number, past one digit too
		expect(versions).toEqual(["2026.12.8-1", "2026.12.8-10"]);
	});

	it("should start again at -0 on a later day", () => {
		// GIVEN a day with several releases
		const latest = "2026.12.8-3";

		// WHEN the next release is cut the following day
		const version = nextVersion(latest, on(2026, 12, 9));

		// THEN the count starts over
		expect(version).toBe("2026.12.9-0");
	});

	it("should write months and days without leading zeros", () => {
		// GIVEN a single-digit month and day
		const day = on(2027, 1, 5);

		// WHEN a release is cut
		const version = nextVersion("2026.12.31-0", day);

		// THEN they aren't padded, since semver forbids leading zeros
		expect(version).toBe("2027.1.5-0");
	});

	it("should refuse when the last release is dated after today", () => {
		// GIVEN a release from tomorrow, as a wrong clock would see it
		const latest = "2026.12.9-0";

		// WHEN a release is cut today
		const cut = () => nextVersion(latest, on(2026, 12, 8));

		// THEN it stops, naming both days, instead of tagging a version that sorts first
		expect(cut).toThrow("The last release, 2026.12.9-0, is dated after today, 2026.12.8.");
	});
});

/** The plugin as release-it builds it, on a copy of a package.json in a temporary folder. */
const pluginOn = (isDryRun: boolean) => {
	const manifest = join(mkdtempSync(join(tmpdir(), "release-calver-")), "package.json");
	writeFileSync(manifest, '{\n  "name": "cli",\n  "version": "0.2.0",\n  "private": true\n}\n');
	// release-it hands a plugin its run's config; the bump reads only isDryRun.
	const plugin = new CalVer({
		namespace: "release-calver",
		options: {},
		container: { config: { isDryRun } },
	} as never);
	plugin.manifest = manifest;
	return { plugin, read: () => readFileSync(manifest, "utf8") };
};

describe("CalVer", () => {
	it("should read the latest version from the package.json", () => {
		// GIVEN a package.json at 0.2.0
		const { plugin } = pluginOn(false);

		// WHEN release-it asks for the latest version
		const latest = plugin.getLatestVersion();

		// THEN it's the package's
		expect(latest).toBe("0.2.0");
	});

	it("should write only the new version, in the file's own format", () => {
		// GIVEN a real run cutting today's first release
		const { plugin, read } = pluginOn(false);
		const version = `${versionDay(new Date())}-0`;

		// WHEN the version is bumped
		plugin.bump(version);

		// THEN only the version line changed, with two-space indents and a final newline
		expect(read()).toBe(`{\n  "name": "cli",\n  "version": "${version}",\n  "private": true\n}\n`);
	});

	it("should leave the package.json alone on a dry run", () => {
		// GIVEN a dry run
		const { plugin, read } = pluginOn(true);
		const before = read();

		// WHEN the version is bumped
		plugin.bump(`${versionDay(new Date())}-0`);

		// THEN nothing is written
		expect(read()).toBe(before);
	});
});
