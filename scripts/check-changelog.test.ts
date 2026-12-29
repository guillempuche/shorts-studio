import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	addToUnreleased,
	changelogProblems,
	misfiledLines,
	parseEntries,
} from "./check-changelog.ts";
import { trackedRepos, writeFiles } from "./test/git.ts";

const makeTracked = trackedRepos();

const CHANGELOG = "# Changelog\n\n## [Unreleased]\n\n## [2026.12.8-0] - 2026-12-08\n\n- Old.\n";

describe("parseEntries", () => {
	it("should read each heading's entries as they're written", () => {
		// GIVEN a file with two headings and an entry with bullets of its own
		const text = "### Added\n\n- One.\n  - Its detail.\n- Two.\n\n### Fixed\n\n- Three.\n";

		// WHEN it's parsed
		const entries = parseEntries("changelog/a.md", text);

		// THEN each section keeps its Markdown, without the blank lines around it
		expect(entries).toEqual([
			{ section: "Added", text: "- One.\n  - Its detail.\n- Two." },
			{ section: "Fixed", text: "- Three." },
		]);
	});

	it("should read a heading with a space before it, and keep a bullet's own # line as text", () => {
		// GIVEN a heading Markdown still shows as one, and a shell comment inside a bullet's code
		const text = "### Added\n\n- Run:\n  ```sh\n  # once\n  ```\n\n ### Fixed\n\n- Two.\n";

		// WHEN it's parsed
		const entries = parseEntries("changelog/a.md", text);

		// THEN the entry under each heading stays there
		expect(entries).toEqual([
			{ section: "Added", text: "- Run:\n  ```sh\n  # once\n  ```" },
			{ section: "Fixed", text: "- Two." },
		]);
	});

	it.each([
		["a section that doesn't exist", "### New\n\n- One.\n", '"### New" isn\'t a section'],
		["a section in lower case", "### added\n\n- One.\n", '"### added" isn\'t a section'],
		["a heading of another level", "### Added\n\n- One.\n\n## Fixed\n\n- Two.\n", '"## Fixed"'],
		["a heading without its space", "### Added\n\n- One.\n\n###Fixed\n\n- Two.\n", '"###Fixed"'],
		["a heading with no text", "### Added\n\n### Fixed\n\n- One.\n", '"### Added" has no text'],
		["a heading with only empty bullets", "### Added\n\n- \n- \n", '"### Added" has no text'],
		["a version's heading inside an entry", "### Added\n\n- See `## [x]`.\n", 'without "## ["'],
		["an empty file", "\n", "start with a section's heading"],
		["text before the first heading", "- One.\n", "start with a section's heading"],
		[
			"text that isn't a bullet",
			"### Added\n\nOne.\n",
			'start the text under "### Added" with "- "',
		],
	])("should refuse %s, naming the file", (_, text, problem) => {
		// GIVEN a file with one mistake
		// WHEN it's parsed
		const parse = () => parseEntries("changelog/a.md", text);

		// THEN it's refused, with the file and what's wrong
		expect(parse).toThrow(/^changelog\/a\.md: /);
		expect(parse).toThrow(problem);
	});
});

describe("addToUnreleased", () => {
	it("should put each heading once, in the changelog's order, with [Unreleased]'s entries first", () => {
		// GIVEN an [Unreleased] with a heading that two branches both added, and a file's entries
		const changelog = CHANGELOG.replace(
			"## [Unreleased]\n",
			"## [Unreleased]\n\n### Fixed\n\n- Line one.\n\n### Fixed\n\n- Line two.\n",
		);
		const entries = parseEntries("changelog/a.md", "### Fixed\n\n- File.\n\n### Added\n\n- New.\n");

		// WHEN the file's entries are added
		const result = addToUnreleased(changelog, entries);

		// THEN the section is whole and the rest of the changelog is as it was
		expect(result).toBe(
			"# Changelog\n\n## [Unreleased]\n\n### Added\n\n- New.\n\n### Fixed\n\n- Line one.\n- Line two.\n- File.\n\n## [2026.12.8-0] - 2026-12-08\n\n- Old.\n",
		);
	});

	it("should leave the changelog as it is when there's nothing to add", () => {
		// GIVEN an empty [Unreleased] and no files
		// WHEN nothing is added
		// THEN the text is the same, so the release still finds nothing to publish
		expect(addToUnreleased(CHANGELOG, [])).toBe(CHANGELOG);
	});
});

describe("misfiledLines", () => {
	it("should name what a released section gained since its tag, and nothing else", () => {
		// GIVEN an old entry's new detail and a new entry, both merged into a released section, and one
		// still under [Unreleased]
		const mergedLate = "  - Its new detail.\n\n### Fixed\n\n- Merged late.\n";
		const now = `${CHANGELOG.replace("[Unreleased]\n", "[Unreleased]\n\n### Added\n\n- Next.\n")}${mergedLate}`;

		// WHEN the changelog is compared with the last release's
		// THEN only the lines nobody published are named, with their section; once a release has them,
		// nothing is
		expect(misfiledLines(now, CHANGELOG)).toEqual([
			"[2026.12.8-0] - Its new detail.",
			"[2026.12.8-0] - Merged late.",
		]);
		expect(misfiledLines(now, now)).toEqual([]);
	});
});

describe("changelogProblems", () => {
	it("should accept good entries of both kinds and skip the folder's README", () => {
		// GIVEN a line under [Unreleased], an entry file and the folder's README
		const root = makeTracked({
			"CHANGELOG.md": CHANGELOG.replace("[Unreleased]\n", "[Unreleased]\n\n### Added\n\n- One.\n"),
			"changelog/README.md": "# How to write one\n",
			"changelog/a.md": "### Fixed\n\n- Two.\n",
		});

		// WHEN they're checked
		// THEN nothing is wrong
		expect(changelogProblems(root)).toEqual([]);
	});

	it("should be part of pnpm check", () => {
		// GIVEN this repository's scripts
		const manifest = readFileSync(join(import.meta.dirname, "../package.json"), "utf8");

		// WHEN `check` is read
		// THEN it runs this check, so CI does too
		expect(JSON.parse(manifest).scripts.check).toContain("node scripts/check-changelog.ts");
	});

	it("should accept a new entry that shares a detail with a released one", () => {
		// GIVEN a released entry and a new one with the same nested line
		const root = makeTracked({
			"CHANGELOG.md": `${CHANGELOG}  - On macOS only.\n`,
			"changelog/a.md": "### Added\n\n- New.\n  - On macOS only.\n",
		});

		// WHEN it's checked
		// THEN nothing is wrong
		expect(changelogProblems(root)).toEqual([]);
	});

	it("should refuse an entry that a release already published", () => {
		// GIVEN a file a stacked branch brought back, with its published entry and a new one
		const root = makeTracked({
			"CHANGELOG.md": CHANGELOG,
			"changelog/a.md": "### Added\n\n- New.\n- Old.\n",
		});

		// WHEN it's checked
		// THEN the published entry is named, with its version
		expect(changelogProblems(root)).toEqual([
			"changelog/a.md: 2026.12.8-0 already published this entry; remove it: - Old.",
		]);
	});

	it("should report every bad file, a new one too, and [Unreleased]", () => {
		// GIVEN mistakes under [Unreleased], in a tracked file, in one git doesn't know yet, and
		// files the release wouldn't recognise
		const root = makeTracked({
			"CHANGELOG.md": CHANGELOG.replace("[Unreleased]\n", "[Unreleased]\n\n### New\n\n- One.\n"),
			"changelog/a.md": "### Added\n",
			"changelog/b/c.md": "### Added\n\n- Two.\n",
			"changelog/d.txt": "### Added\n\n- Three.\n",
		});
		writeFiles(root, { "changelog/new.md": "### Oops\n\n- Four.\n" });

		// WHEN they're checked
		const problems = changelogProblems(root);

		// THEN each is reported by name
		expect(problems).toEqual([
			expect.stringContaining('CHANGELOG.md, [Unreleased]: "### New"'),
			expect.stringContaining('changelog/a.md: "### Added" has no text'),
			expect.stringContaining("changelog/b/c.md: name it changelog/<change>.md"),
			expect.stringContaining("changelog/d.txt: name it changelog/<change>.md"),
			expect.stringContaining('changelog/new.md: "### Oops"'),
		]);
	});
});
