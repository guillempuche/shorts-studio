import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import ReleaseChangelog from "./release-changelog.ts";
import { committedRepos, git, writeFiles } from "./test/git.ts";

const LATEST = "2026.12.8-0";
const NEXT = "2026.12.8-1";
const RELEASED = `## [${LATEST}] - 2026-12-08\n\n### Added\n\n- Old.\n`;
const changelog = (unreleased: string) =>
	`# Changelog\n\n## [Unreleased]\n\n${unreleased}${RELEASED}`;

const FILES = {
	"CHANGELOG.md": changelog("### Fixed\n\n- A line.\n\n"),
	"changelog/README.md": "# How to write one\n",
	"changelog/b.md": "### Fixed\n\n- File b.\n",
	"changelog/a.md": "### Fixed\n\n- File a.\n\n### Added\n\n- New in a.\n",
};
const NOTES = "### Added\n\n- New in a.\n\n### Fixed\n\n- A line.\n- File a.\n- File b.";

/** The plugin's options as a real release gets them, so a test fails if the config drops it. */
const OPTIONS = JSON.parse(readFileSync(join(import.meta.dirname, "../.release-it.json"), "utf8"))
	.plugins["./scripts/release-changelog.ts"];

const makeReleased = committedRepos({ "CHANGELOG.md": changelog("") }, (first) => {
	git(first, "tag", `v${LATEST}`);
});

/** A repository with `files`, whose last release is tagged on a changelog with nothing to publish. */
const releasedRepo = (files: Readonly<Record<string, string>>): string => {
	const root = makeReleased();
	writeFiles(root, files);
	git(root, "add", "-A");
	return root;
};

/** Runs the plugin's part of a release in `root`, in release-it's order; returns the notes shown. */
const release = async (
	root: string,
	{ isDryRun = false, isIncrement = true } = {},
): Promise<string> => {
	const plugin = new ReleaseChangelog({
		namespace: "release-changelog",
		options: { "release-changelog": { ...OPTIONS, filename: join(root, "CHANGELOG.md") } },
		container: { config: { isDryRun, isIncrement } },
	} as never);
	await plugin.init();
	const notes = plugin.getChangelog(LATEST);
	plugin.bump(NEXT);
	plugin.beforeRelease();
	return notes;
};

const readChangelog = (root: string) => readFileSync(join(root, "CHANGELOG.md"), "utf8");
const has = (root: string, path: string) => existsSync(join(root, path));

describe("ReleaseChangelog", () => {
	it("should publish [Unreleased]'s lines and the files' entries, then delete the files", async () => {
		// GIVEN a line under [Unreleased] and two files, one with two headings
		const root = releasedRepo(FILES);

		// WHEN a release is cut
		const notes = await release(root);

		// THEN the notes and the version's section hold them all, files in name order, and only the
		// folder's README is left
		expect(notes).toBe(NOTES);
		const [, section] = readChangelog(root).split(`## [${NEXT}] - `);
		// The plugin writes today's date, so the test skips it by its length.
		expect(section?.slice("2026-12-08".length)).toBe(`\n\n${NOTES}\n\n${RELEASED}`);
		expect(readChangelog(root)).toContain(`## [Unreleased]\n\n## [${NEXT}]`);
		expect(["README.md", "a.md", "b.md"].map((name) => has(root, `changelog/${name}`))).toEqual([
			true,
			false,
			false,
		]);
	});

	it.each([
		["a dry run", { isDryRun: true }, NOTES],
		[
			"a run that releases the current version again",
			{ isIncrement: false },
			"### Added\n\n- Old.",
		],
	])("should change no file on %s", async (_, run, expected) => {
		// GIVEN entries of both kinds
		const root = releasedRepo(FILES);

		// WHEN the release runs without writing
		const notes = await release(root, run);

		// THEN it shows the notes and leaves everything there
		expect(notes).toBe(expected);
		expect(readChangelog(root)).toBe(FILES["CHANGELOG.md"]);
		expect(has(root, "changelog/a.md")).toBe(true);
	});

	it("should leave alone a file git doesn't track", async () => {
		// GIVEN a draft nobody committed, beside a committed entry
		const root = releasedRepo(FILES);
		writeFiles(root, { "changelog/draft.md": "### Added\n\n- Draft.\n" });

		// WHEN a release is cut
		const notes = await release(root);

		// THEN the draft is neither published nor deleted
		expect(notes).not.toContain("Draft");
		expect(has(root, "changelog/draft.md")).toBe(true);
	});

	it("should refuse when neither place has an entry", async () => {
		// GIVEN an empty [Unreleased] and only the folder's README
		const root = releasedRepo({ "CHANGELOG.md": changelog(""), "changelog/README.md": "# How\n" });

		// WHEN a release is cut
		// THEN it stops, and the changelog is as it was
		await expect(release(root)).rejects.toThrow('no entries under "Unreleased"');
		expect(readChangelog(root)).toBe(changelog(""));
	});

	it.each([
		["a release", {}],
		["a dry run", { isDryRun: true }],
	])("should stop %s when a released section gained an entry", async (_, run) => {
		// GIVEN a branch's line that git merged into the section the last release published
		const merged = `${FILES["CHANGELOG.md"]}\n### Fixed\n\n- Merged late.\n`;
		const root = releasedRepo({ ...FILES, "CHANGELOG.md": merged });

		// WHEN the next release starts
		const start = release(root, run);

		// THEN it says where the line goes, names it and its section, and nothing changed
		await expect(start).rejects.toThrow(
			/Move new entries to a file, changelog\/<change>\.md.*\n {2}\[2026\.12\.8-0\] - Merged late\./,
		);
		expect(readChangelog(root)).toBe(merged);
		expect(has(root, "changelog/a.md")).toBe(true);
	});

	it("should stop on a file the check would refuse", async () => {
		// GIVEN a file with an unknown section, on a dry run, which skips the checks
		const root = releasedRepo({ ...FILES, "changelog/c.md": "### New\n\n- One.\n" });

		// WHEN the release starts
		// THEN it names the file instead of leaving its entry out
		await expect(release(root, { isDryRun: true })).rejects.toThrow("changelog/c.md");
	});
});
