// Fails when an entry of the next release's notes couldn't be published.
//   node scripts/check-changelog.ts
//
// Entries wait in a file per change (changelog/README.md), or under [Unreleased] in CHANGELOG.md.
// The release (release-changelog.ts) reads both with the functions below, so it can publish whatever
// passes here. It alone also compares the released sections with the last tag, which CI doesn't have.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Keep a Changelog's sections, in the order a release lists them.
const SECTIONS = ["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"] as const;

const ENTRY_FILE = /^changelog\/[^/]+\.md$/;
const FOLDER_README = "changelog/README.md";
const UNRELEASED = "## [Unreleased]";

/** What one source says under one heading: its bullets, without the heading. */
export type Entry = { readonly section: (typeof SECTIONS)[number]; readonly text: string };

/** Whether `path`, relative to the repository, is a change's entry file. */
export const isEntryFile = (path: string): boolean =>
	ENTRY_FILE.test(path) && path !== FOLDER_README;

/** The entries in `text`; throws, naming `source`, on what a release couldn't publish. */
export const parseEntries = (source: string, text: string): Array<Entry> => {
	// Every line that starts with # opens a part, so a mistyped heading can't pass as text. One space
	// before it is still a heading; with two it belongs to the bullet above.
	const parts = text.trim().split(/^(?= ?#)/m);
	if (!parts[0]?.startsWith("#")) {
		throw new Error(`${source}: start with a section's heading, such as "### Added".`);
	}

	return parts.map((part) => {
		const [firstLine = "", ...lines] = part.split("\n");
		const heading = firstLine.trim();
		const section = SECTIONS.find((name) => heading === `### ${name}`);
		if (section === undefined) {
			const known = SECTIONS.map((name) => `### ${name}`).join(", ");
			throw new Error(`${source}: "${heading}" isn't a section. Use one of: ${known}.`);
		}
		const bullets = lines.join("\n").trim();
		// Bullets with nothing after their dash count as no text.
		if (/^[-\s]*$/.test(bullets)) {
			throw new Error(
				`${source}: "${heading}" has no text. Write an entry under it, or remove it.`,
			);
		}
		// Text without a bullet would join the last entry of the source before it.
		if (!bullets.startsWith("- ")) {
			throw new Error(`${source}: start the text under "${heading}" with "- ".`);
		}
		// keep-a-changelog ends the notes at the next "## [", even in the middle of a line.
		if (bullets.includes("## [")) {
			throw new Error(`${source}: write it without "## [", where the release's notes would end.`);
		}
		return { section, text: bullets };
	});
};

/**
 * Every path under changelog/ but its README, relative to `root`, in the order a release lists
 * them. Only what git tracks, unless `lsFilesFlags` asks `git ls-files` for more.
 */
export const changelogFiles = (root: string, ...lsFilesFlags: Array<string>): Array<string> =>
	execFileSync("git", ["ls-files", "-z", "--cached", ...lsFilesFlags, "--", "changelog/"], {
		cwd: root,
		encoding: "utf8",
	})
		.split("\0")
		.filter((path) => path !== "" && path !== FOLDER_README)
		// A file deleted from the folder stays in git's list until the deletion is staged.
		.filter((path) => existsSync(join(root, path)))
		.sort();

/** Where the text under [Unreleased] starts and ends in `changelog`. */
const unreleasedRange = (changelog: string): [start: number, end: number] => {
	const headingStart = changelog.indexOf(UNRELEASED);
	if (headingStart === -1) throw new Error(`CHANGELOG.md: the "${UNRELEASED}" section is missing.`);
	const start = headingStart + UNRELEASED.length;
	const nextVersion = changelog.indexOf("\n## [", start);
	return [start, nextVersion === -1 ? changelog.length : nextVersion];
};

/** Every line of text in `changelog`'s released sections, and the version it's under. */
const releasedLines = (changelog: string): Map<string, string> => {
	const [, end] = unreleasedRange(changelog);
	const lines = new Map<string, string>();
	let version = "";
	for (const line of changelog.slice(end).split("\n")) {
		version = /^## \[(.+?)\]/.exec(line)?.[1] ?? version;
		// A heading alone says nothing that notes could miss.
		if (line.trim() !== "" && !line.startsWith("#")) lines.set(line, version);
	}
	return lines;
};

/**
 * Lines in `changelog`'s released sections that `atLastRelease`, the same file in the last
 * release's tag, doesn't have. A branch from before a release adds its lines there when it merges
 * after it, without a conflict, and no release's notes would ever hold them.
 */
export const misfiledLines = (changelog: string, atLastRelease: string): Array<string> => {
	const shipped = releasedLines(atLastRelease);
	return [...releasedLines(changelog)]
		.filter(([line]) => !shipped.has(line))
		.map(([line, version]) => `[${version}] ${line.trim()}`);
};

/** `parseEntries`, which also refuses an entry that `changelog` already has in a release. */
const parseNewEntries = (source: string, text: string, changelog: string): Array<Entry> => {
	const entries = parseEntries(source, text);
	const released = releasedLines(changelog);
	const lines = entries.flatMap((entry) => entry.text.split("\n"));
	// Only whole entries: two of them can share a detail, or a line of code.
	for (const bullet of lines.filter((line) => line.startsWith("- "))) {
		const version = released.get(bullet);
		// A branch stacked on another can bring back a file its release deleted.
		if (version !== undefined) {
			throw new Error(`${source}: ${version} already published this entry; remove it: ${bullet}`);
		}
	}
	return entries;
};

/** The entries in one of `changelogFiles`' paths, for the release after those in `changelog`. */
export const readEntryFile = (root: string, path: string, changelog: string): Array<Entry> => {
	if (!isEntryFile(path)) {
		throw new Error(`${path}: name it changelog/<change>.md, or the release won't find it.`);
	}
	return parseNewEntries(path, readFileSync(join(root, path), "utf8"), changelog);
};

const unreleasedEntries = (changelog: string): Array<Entry> => {
	const text = changelog.slice(...unreleasedRange(changelog));
	return text.trim() === "" ? [] : parseNewEntries("CHANGELOG.md, [Unreleased]", text, changelog);
};

/** `changelog` with `entries` added under [Unreleased], after its own, each heading once. */
export const addToUnreleased = (changelog: string, entries: ReadonlyArray<Entry>): string => {
	const all = [...unreleasedEntries(changelog), ...entries];
	if (all.length === 0) return changelog;

	const sections = SECTIONS.flatMap((section) => {
		const texts = all.filter((entry) => entry.section === section).map((entry) => entry.text);
		return texts.length === 0 ? [] : [`### ${section}\n\n${texts.join("\n")}\n`];
	});
	const [start, end] = unreleasedRange(changelog);
	return `${changelog.slice(0, start)}\n\n${sections.join("\n")}${changelog.slice(end)}`;
};

/** What a release would refuse in `root`'s entries, one message per file. */
export const changelogProblems = (root: string): Array<string> => {
	const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
	const reads = [
		() => unreleasedEntries(changelog),
		...changelogFiles(root, "--others", "--exclude-standard").map(
			(path) => () => readEntryFile(root, path, changelog),
		),
	];
	return reads.flatMap((read) => {
		try {
			read();
			return [];
		} catch (error) {
			return [error instanceof Error ? error.message : String(error)];
		}
	});
};

// import.meta.main, not a comparison with process.argv[1]: started through a symbolic link, the
// two paths differ and the check would pass without checking anything.
if (import.meta.main) {
	const problems = changelogProblems(join(import.meta.dirname, ".."));
	if (problems.length > 0) {
		console.error(
			`Changelog entries a release can't publish (changelog/README.md):\n  ${problems.join("\n  ")}`,
		);
		process.exitCode = 1;
	} else {
		console.log("Every changelog entry can be published.");
	}
}
