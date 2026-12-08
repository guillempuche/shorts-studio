// A release-it plugin (.release-it.json): the version is the day the release is cut, and it lives
// in apps/cli/package.json alone, where the CLI, the Nix package and release.yml read it.
//
// The form is `yyyy.m.d-n`, with `n` counting that day's releases from 0: 2026.12.8-0, then
// 2026.12.8-1. `n` is a semver prerelease, not a fourth number, because release-it and
// @release-it/keep-a-changelog parse versions as semver: release-it cuts `2026.12.8.0` to
// `2026.12.8` in its commit message, and keep-a-changelog refuses a CHANGELOG holding such a
// section. With `-n` on every release, semver order is date order. Months and days aren't padded,
// since semver forbids leading zeros.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Plugin } from "release-it";

const MANIFEST = join(import.meta.dirname, "..", "apps", "cli", "package.json");

const DATE_VERSION = /^(\d+)\.(\d+)\.(\d+)-(\d+)$/;

/** A day as one number that sorts like the day: 2026.12.8 is 20261208. */
const dayNumber = (year: number, month: number, date: number) => year * 10_000 + month * 100 + date;

/** A day as it appears in a version, by the machine's own calendar: 2026.12.8. */
export const versionDay = (day: Date) =>
	`${day.getFullYear()}.${day.getMonth() + 1}.${day.getDate()}`;

/** The version after `latest` for a release cut on `day`, by the machine's own calendar. */
export const nextVersion = (latest: string, day: Date): string => {
	const [year, month, date] = [day.getFullYear(), day.getMonth() + 1, day.getDate()];
	const today = versionDay(day);

	const released = DATE_VERSION.exec(latest);
	if (released === null) return `${today}-0`;

	const [lastYear, lastMonth, lastDate, lastCount] = released.slice(1).map(Number) as [
		number,
		number,
		number,
		number,
	];
	const daysOrder = dayNumber(lastYear, lastMonth, lastDate) - dayNumber(year, month, date);
	// A release dated after today means a wrong clock, and its tag would sort before the last one.
	if (daysOrder > 0) {
		throw new Error(
			`The last release, ${latest}, is dated after today, ${today}. Check the clock.`,
		);
	}

	return daysOrder === 0 ? `${today}-${lastCount + 1}` : `${today}-0`;
};

export default class CalVer extends Plugin {
	/** The one file that holds the version; tests point it at a copy. */
	manifest = MANIFEST;

	private readManifest() {
		return JSON.parse(readFileSync(this.manifest, "utf8")) as { version: string };
	}

	// release-it's own version plugin would offer semver bumps; this one answers instead.
	static override disablePlugin() {
		return "version";
	}

	override getLatestVersion() {
		return this.readManifest().version;
	}

	// Despite the name, release-it asks this hook first on every run, not only in CI, so it never
	// falls back to its interactive prompt.
	override getIncrementedVersionCI({ latestVersion }: { latestVersion: string }) {
		return nextVersion(latestVersion, new Date());
	}

	override bump(version: string) {
		if (this.config.isDryRun) return;
		// Two-space JSON is how syncpack and .editorconfig keep every package.json.
		const manifest = { ...this.readManifest(), version };
		writeFileSync(this.manifest, `${JSON.stringify(manifest, null, 2)}\n`);
	}
}
