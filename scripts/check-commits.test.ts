import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	messageProblems,
	presentTenseWords,
	readVocabulary,
	withoutGitComments,
} from "./check-commits.ts";
import { cleanEnv, commitStaged, git, makeRepo, tempFolder, writeFiles } from "./test/git.ts";

const SCRIPT = join(import.meta.dirname, "check-commits.ts");
const SETTINGS = readFileSync(join(import.meta.dirname, "../.claude/git-workflow.md"), "utf8");
const VOCABULARY = readVocabulary(SETTINGS);

const rulesBroken = (message: string) =>
	messageProblems(message, VOCABULARY).map((problem) => problem.rule);

const check = (cwd: string, ...args: Array<string>) =>
	spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: cleanEnv(), encoding: "utf8" });

const commit = (root: string, message: string) =>
	git(root, "-c", "maintenance.auto=false", "commit", "-q", "--allow-empty", "-m", message);

describe("readVocabulary", () => {
	it("should know the skill's types and scopes and the repository's own", () => {
		// GIVEN this repository's settings
		// WHEN they're read
		// THEN a base type, an extra one, a package's scope and a functional one are all there
		expect(VOCABULARY.types).toEqual(expect.arrayContaining(["feat", "cicd", "ai"]));
		expect(VOCABULARY.scopes).toEqual(expect.arrayContaining(["review-contract", "openspec"]));
	});

	it("should say so when the settings have no scopes", () => {
		// GIVEN settings whose scopes were removed
		// WHEN they're read
		// THEN the file is blamed, and not every message's scope
		expect(() => readVocabulary("---\ntypes: [cicd, ai]\n---\n")).toThrow(
			".claude/git-workflow.md",
		);
	});
});

describe("messageProblems", () => {
	it.each([
		["a subject alone", "feat(cli): add a health check"],
		["a subject of exactly 72 characters", `fix: ${"a".repeat(67)}`],
		[
			"bullets, one of them starting with code",
			"fix: a\n\n- Made it stop.\n- `post show` said so.",
		],
		[
			"a period inside closing quotes or brackets",
			'fix: a\n\n- Said "done."\n- Stopped (at once.)',
		],
		["a closing line after the bullets", "fix: a\n\n- Made it stop.\n\nRefs #45\nCloses #46, #47"],
		["a closing line alone", "fix: a\n\nCloses #412"],
		["a # in code, in a name, or after a repository", "fix: a\n\n- Kept `#53`, C# and a/b#53."],
		["attribution named in a bullet", "fix: a\n\n- Refused `Co-Authored-By` lines."],
	])("should accept %s", (_, message) => {
		// GIVEN a message that follows the rules
		// WHEN it's checked
		// THEN nothing is wrong
		expect(rulesBroken(message)).toEqual([]);
	});

	it.each([
		["a sentence as its subject", "Fixed the login", 'isn\'t "type(scope): text"'],
		["no space after the colon", "fix:stop it", 'isn\'t "type(scope): text"'],
		["an unknown type", "perf: cache the looks", 'Unknown type "perf"'],
		["an unknown scope", "fix(web): stop it", 'Unknown scope "web"'],
		["73 characters", `fix: ${"a".repeat(68)}`, "has 73 characters"],
		["a capital after the colon", "docs: README and setup", "starts with a capital"],
		["a final period", "fix: stop it.", "ends with a period"],
		["its type again as the verb", "fix: fixes the login", 'repeats its type, "fix"'],
		["document as a docs verb", "docs: document covers", 'repeats its type, "docs"'],
	])("should refuse a subject with %s", (_, message, rule) => {
		// GIVEN a subject with one mistake
		// WHEN it's checked
		// THEN that rule alone is named
		expect(rulesBroken(message)).toEqual([expect.stringContaining(rule)]);
	});

	it.each([
		["text that isn't a bullet", "It stopped.", "isn't a bullet"],
		["a nested bullet", "- It stopped.\n  - At once.", "isn't a bullet"],
		["a bullet in lower case", "- it stopped.", "doesn't start with a capital"],
		["a bullet with no period", "- It stopped", "doesn't end with a period"],
		["six bullets", "- One.\n- Two.\n- Three.\n- Four.\n- Five.\n- Six.", "has 6 bullets"],
		["a bullet of four sentences", "- It ran. It fell. It rose. It won.", "has 4 sentences"],
		["an issue's number in a bullet", "- Undid #53 again.", '"#53" in the body'],
		["a colour GitHub would link", "- Painted it #b05220.", '"#b05220" in the body'],
		["a co-author", "- It stopped.\n\nCo-Authored-By: A <a@example.com>", "attribution"],
		["a tool's credit", "🤖 Generated with [Tool](https://example.com)", "attribution"],
		["a closing line before a bullet", "Refs #45\n\n- It stopped.", "isn't a bullet"],
	])("should refuse a body with %s", (_, body, rule) => {
		// GIVEN a good subject and a body with one mistake
		// WHEN it's checked
		// THEN that rule is named
		expect(rulesBroken(`fix: stop it\n\n${body}`)).toContainEqual(expect.stringContaining(rule));
	});

	it("should show a wrapped bullet's second line and how to fix it", () => {
		// GIVEN a bullet wrapped over two lines
		const message = "fix: stop it\n\n- It stopped once the\n  user asked.";

		// WHEN it's checked
		// THEN the line is shown with what to do about it
		expect(messageProblems(message, VOCABULARY)).toContainEqual({
			rule: "A body line isn't a bullet",
			line: "  user asked.",
			fix: expect.stringContaining("each bullet is one line"),
		});
	});

	it("should refuse a body with no empty line above it", () => {
		// GIVEN a bullet right under the subject
		// WHEN it's checked
		// THEN the missing line is named
		expect(rulesBroken("fix: stop it\n- It stopped.")).toEqual(["No empty line after the subject"]);
	});

	it.each([
		["a release", "chore: release 2026.12.30-0\n\nany text"],
		["an archive", "docs(openspec): archive clean-stop\n\nany text"],
		[
			"a vendored library's squash",
			"Squashed 'docs/vendors/effect/' content from commit 506eef1\n\ngit-subtree-dir: docs/vendors/effect",
		],
	])("should let %s through", (_, message) => {
		// GIVEN a message that a tool or a fixed step wrote
		// WHEN it's checked
		// THEN nothing is wrong, whatever its body says
		expect(rulesBroken(message)).toEqual([]);
	});

	it.each([
		["a change that only mentions releasing", "chore: release the lock.", "ends with a period"],
		["a squash from elsewhere", "Squashed 'packages/x/' content from commit 1", "isn't"],
	])("should still check %s", (_, message, rule) => {
		// GIVEN a message that only resembles one let through
		// WHEN it's checked
		// THEN its mistake is named
		expect(rulesBroken(message)).toEqual([expect.stringContaining(rule)]);
	});
});

describe("presentTenseWords", () => {
	it("should name likely present-tense words", () => {
		// GIVEN a bullet that slips into the present
		// WHEN it's read
		// THEN its verbs are named
		expect(presentTenseWords("fix: a\n\n- It now fails, and that isn't what it keeps.")).toEqual([
			"now fails",
			"isn't",
			"keeps",
		]);
	});

	it("should leave out code, quotes, the subject and verbs after another", () => {
		// GIVEN those words only where the past tense doesn't apply
		const message =
			'fix: say what is wrong\n\n- Said "it is done" and `is` when it didn\'t have to do it.';

		// WHEN it's read
		// THEN none is named
		expect(presentTenseWords(message)).toEqual([]);
	});
});

describe("withoutGitComments", () => {
	it("should drop git's comments and the diff of commit -v, and keep a line that starts with #12", () => {
		// GIVEN the file git's editor leaves, with Windows line endings
		const file =
			"fix: a\r\n\r\n#12 was wrong\r\n# Please enter\r\n#\r\n# ------------------------ >8 ------------------------\r\n+diff\r\n";

		// WHEN it's cleaned
		// THEN only the message is left, and the mistake in it can still be refused
		expect(withoutGitComments(file)).toBe("fix: a\n\n#12 was wrong");
	});
});

describe("check-commits --message", () => {
	it("should refuse a bad message, naming the rule, the line and the fix", () => {
		// GIVEN a repository and a message with a bullet in lower case
		const root = makeRepo({ "a.txt": "a" });
		writeFiles(root, { message: "fix: stop it\n\n- it stopped.\n" });

		// WHEN the hook runs
		const { status, stderr } = check(root, "--message", "message");

		// THEN the commit is stopped, with what to change
		expect(status).toBe(1);
		expect(stderr).toContain(
			"A bullet doesn't start with a capital:\n    - it stopped.\n    → Start with a capital",
		);
	});

	it("should only warn about the present tense", () => {
		// GIVEN a message whose one doubt is its tense
		const root = makeRepo({ "a.txt": "a" });
		writeFiles(root, { message: "fix: stop it\n\n- It now stops.\n" });

		// WHEN the hook runs
		const { status, stderr } = check(root, "--message", "message");

		// THEN the commit goes on, with a warning
		expect(status).toBe(0);
		expect(stderr).toContain("Maybe in the present tense: now stops");
	});

	it("should let a fixup and a merge through", () => {
		// GIVEN a fixup's message, and a repository in the middle of a merge
		const root = makeRepo({ "a.txt": "a" });
		writeFiles(root, { fixup: "fixup! fix: stop it\n", merge: "Merge branch 'other'\n" });
		const fixup = check(root, "--message", "fixup");
		const outsideMerge = check(root, "--message", "merge");
		writeFiles(root, { ".git/MERGE_HEAD": `${git(root, "rev-parse", "HEAD")}\n` });

		// WHEN the hook runs for each
		const duringMerge = check(root, "--message", "merge");

		// THEN both pass, and the merge's words pass only during a merge
		expect([fixup.status, outsideMerge.status, duringMerge.status]).toEqual([0, 1, 0]);
	});
});

describe("check-commits --range", () => {
	it("should check only the branch's own commits, and none of its merges", () => {
		// GIVEN bad messages on main, before and after the branch started, and main merged back in
		const root = makeRepo({ "a.txt": "a" });
		git(root, "switch", "-q", "-c", "change");
		commit(root, "fix: stop it");
		git(root, "switch", "-q", "main");
		writeFiles(root, { "b.txt": "b" });
		git(root, "add", "-A");
		commitStaged(root);
		git(root, "switch", "-q", "change");
		git(root, "-c", "maintenance.auto=false", "merge", "-q", "-m", "Merge main", "main");

		// WHEN the branch is checked, and again once it has a bad message of its own
		const good = check(root, "--range", "main", "change");
		commit(root, "Oops");
		const bad = check(root, "--range", "main", "change");

		// THEN main's messages and the merge never count, and the branch's own does
		expect(good).toMatchObject({ status: 0, stdout: expect.stringContaining("the rules: 1.") });
		expect(bad.status).toBe(1);
		expect(bad.stderr.match(/✗ .*/g)).toEqual(["✗ Oops"]);
	});

	it("should fail when it can't read the commits", () => {
		// GIVEN a base that doesn't exist, and a folder outside any repository
		const root = makeRepo({ "a.txt": "a" });

		// WHEN each is checked, and once with no arguments at all
		const results = [
			check(root, "--range", "gone", "main"),
			check(tempFolder(), "--range", "main", "main"),
			check(root),
		];

		// THEN none passes without having checked anything
		expect(results.map(({ status }) => status)).toEqual([1, 1, 1]);
	});
});
