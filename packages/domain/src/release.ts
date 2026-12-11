// Releases and how to install one: comparing calendar versions (`yyyy.m.d-n`, as
// scripts/release-calver.ts cuts them) and the words that tell someone a newer one is out.

import { Order } from "effect";

// A release tag (`v2026.12.8-1`) or version (`2026.12.8-1`), capturing its four numbers.
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)-(\d+)$/;

const numbersOf = (version: string): ReadonlyArray<number> | undefined =>
	VERSION.exec(version.trim())?.slice(1).map(Number);

/** The version a release tag names, without its `v`, or undefined when it isn't one. */
export const versionOfTag = (tag: string): string | undefined =>
	numbersOf(tag) === undefined ? undefined : tag.trim().replace(/^v/, "");

/**
 * Whether `latest` is a later release than `current`. A version that doesn't parse is never
 * newer, so a strange tag can't tell anyone to update.
 */
export const isNewerRelease = (latest: string, current: string): boolean => {
	const [latestParts, currentParts] = [numbersOf(latest), numbersOf(current)];
	return (
		latestParts !== undefined &&
		currentParts !== undefined &&
		isLaterVersion(latestParts, currentParts)
	);
};

// Year, month, day, then that day's count: compared number by number, the first that differs decides.
const isLaterVersion = Order.isGreaterThan(Order.Array(Order.Number));

const RAW_MAIN_URL = "https://raw.githubusercontent.com/guillempuche/shorts-studio/main";

/**
 * The one command that installs the latest release over this one, as README.md names it. An
 * `installDir` other than the installer's default is passed on (`SHORTS_INSTALL_DIR`), so the
 * update replaces this copy instead of adding a second one in the default folder.
 */
export const installCommand = (platform: NodeJS.Platform, installDir?: string): string => {
	if (platform === "win32") {
		const setDir =
			installDir === undefined ? "" : `$env:SHORTS_INSTALL_DIR = ${powerShellQuoted(installDir)}; `;
		return `${setDir}irm ${RAW_MAIN_URL}/install.ps1 | iex`;
	}
	// After the pipe, so the variable reaches the `sh` that runs the installer, not `curl`.
	const setDir = installDir === undefined ? "" : `SHORTS_INSTALL_DIR=${shellQuoted(installDir)} `;
	return `curl -fsSL ${RAW_MAIN_URL}/install.sh | ${setDir}sh`;
};

const shellQuoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
const powerShellQuoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** The two lines that say a newer release is out and how to get it. */
export const updateNotice = (
	current: string,
	latest: string,
	platform: NodeJS.Platform,
	installDir?: string,
): ReadonlyArray<string> => [
	`shorts-studio ${latest} is out (you have ${current}).`,
	`Update: ${installCommand(platform, installDir)}`,
];
