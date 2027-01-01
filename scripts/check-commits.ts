// Fails when a commit message breaks the `commit` skill's rules.
//   node scripts/check-commits.ts --message <file>          one message, from the commit-msg hook
//   node scripts/check-commits.ts --range <base> <head>     a pull request's commits, from CI
//
// Scopes and extra types come from .claude/git-workflow.md. Only new commits are checked: some of
// those already on main break a rule, and published history isn't rewritten. The body's past tense
// is only a warning, since a script can't tell every verb from a noun.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SETTINGS = ".claude/git-workflow.md";
// The skill's own types and functional scopes, which every repository has.
const BASE_TYPES = ["feat", "fix", "refactor", "chore", "docs", "test", "revert"];
const FUNCTIONAL_SCOPES = ["openspec", "skills", "agents", "mcp", "release", "deploy"];

const MAX_SUBJECT = 72;
const MAX_BULLETS = 5;
// The skill asks for "a sentence or two". One more passes, since counting them is a guess.
const MAX_SENTENCES = 3;

const TRAILER = /^(?:Refs|Closes|Fixes) #\d+(?:, (?:(?:Refs|Closes|Fixes) )?#\d+)*$/;
// A bullet may start with "Generated with", so only a line without a dash counts as attribution.
const ATTRIBUTION = /^\W*co-authored-by:|^[^\w-]*generated with\b/i;
// `owner/repo#123` is a whole reference and "C#" isn't one, so the # needs no letter before it.
const BARE_REFERENCE = /(?<![\w/])#\w+/;
const SENTENCE_END = /[.!?]["')”’]*\s+(?=["'(“‘]?[\p{Lu}`])/gu;

const PRESENT_TENSE = new RegExp(
	[
		// "what to do" and "would have" are fine in a sentence about the past.
		String.raw`(?<!\b(?:to|would|could|should|might|must|did|didn['’]t) )\b(?:do|have)\b(?!['’])`,
		String.raw`\b(?:is|are|has|does|can|will)\b(?!['’])`,
		String.raw`\b(?:isn|aren|hasn|haven|doesn|don|can|won)['’]t\b`,
		String.raw`\bcannot\b`,
		String.raw`\bnow [a-z]+s\b`,
		String.raw`\b(?:allows|asks|fails|gets|gives|keeps|lets|makes|means|reads|refuses|returns|says|stays|takes|uses)\b`,
	].join("|"),
	"gi",
);

export type Vocabulary = {
	readonly types: ReadonlyArray<string>;
	readonly scopes: ReadonlyArray<string>;
};
export type Problem = { readonly rule: string; readonly line: string; readonly fix: string };

/** The types and scopes a subject may use, given the text of the repository's settings file. */
export const readVocabulary = (settings: string): Vocabulary => {
	const types = /^types: *\[([^\]]*)\]/m.exec(settings)?.[1];
	const scopes = /^scopes:\n((?: +.+\n)+)/m.exec(settings)?.[1];
	// Without them every scope would be refused, for a reason that isn't the message's.
	if (types === undefined || scopes === undefined) {
		throw new Error(`${SETTINGS}: no "types: [...]" or no list under "scopes:".`);
	}
	const packageScopes = [...scopes.matchAll(/: *(\S+) *$/gm)].map((match) => match[1] ?? "");
	return {
		types: [...BASE_TYPES, ...types.split(",").map((type) => type.trim())],
		scopes: [...new Set([...packageScopes, ...FUNCTIONAL_SCOPES])],
	};
};

/** What git will record from the file it gives a commit-msg hook: no comments, no diff. */
export const withoutGitComments = (text: string): string => {
	const [message = ""] = text.split(/^# -+ >8 -+$/m);
	return message
		.split(/\r?\n/)
		.filter((line) => !/^#(\s|$)/.test(line))
		.join("\n")
		.trim();
};

/** Whether a tool or a fixed step wrote `message`, whose wording nobody chooses. */
const isExempt = (message: string): boolean =>
	/^chore: release \d/.test(message) ||
	/^docs\(openspec\): archive \S/.test(message) ||
	(message.startsWith("Squashed 'docs/vendors/") &&
		/^git-subtree-dir: docs\/vendors\//m.test(message));

const withoutCode = (text: string): string => text.replace(/`[^`]*`/g, "`code`");

/** The first word of a subject that only says its type again, such as "fix: fixes …". */
const repeatsType = (type: string, text: string): boolean => {
	const word = type === "docs" ? "(?:docs?|document)" : type;
	return new RegExp(`^${word}(?:s|es|ed|ing)?\\b`, "i").test(text);
};

const subjectProblems = (subject: string, { types, scopes }: Vocabulary): Array<Problem> => {
	const found: Array<Problem> = [];
	const add = (rule: string, fix: string) => found.push({ rule, line: subject, fix });

	const length = [...subject].length;
	if (length > MAX_SUBJECT) {
		add(
			`The subject has ${length} characters, over ${MAX_SUBJECT}`,
			`Cut ${length - MAX_SUBJECT} or more, and move the detail to a bullet.`,
		);
	}
	if (subject.endsWith(".")) add("The subject ends with a period", "Remove the period.");

	const [, type, scope, text] = /^([a-z]+)(?:\(([^()]*)\))?: (\S.*)$/.exec(subject) ?? [];
	if (type === undefined || text === undefined) {
		add(
			'The subject isn\'t "type(scope): text" or "type: text"',
			`Start with one of ${types.join(", ")}, then a colon and one space.`,
		);
		return found;
	}
	if (!types.includes(type)) add(`Unknown type "${type}"`, `Use one of ${types.join(", ")}.`);
	if (scope !== undefined && !scopes.includes(scope)) {
		add(
			`Unknown scope "${scope}"`,
			`Use one of ${scopes.join(", ")}, or no scope when the change has several.`,
		);
	}
	if (/^\p{Lu}/u.test(text)) {
		add("The subject's text starts with a capital", "Start with a verb in lower case.");
	}
	if (repeatsType(type, text)) {
		add(
			`The subject repeats its type, "${type}"`,
			'Use a verb that says more: "fix: resolve …" instead of "fix: fix …".',
		);
	}
	return found;
};

const bulletProblems = (line: string): Array<Problem> => {
	const found: Array<Problem> = [];
	const add = (rule: string, fix: string) => found.push({ rule, line, fix });
	const text = line.slice(2);

	if (!/^[\p{Lu}`]/u.test(text)) {
		add("A bullet doesn't start with a capital", "Start with a capital, or with `code`.");
	}
	if (!/\.["')”’]*$/.test(text)) {
		add("A bullet doesn't end with a period", "End it with one, and keep it all on one line.");
	}
	const sentences = (withoutCode(text).match(SENTENCE_END)?.length ?? 0) + 1;
	if (sentences > MAX_SENTENCES) {
		add(
			`A bullet has ${sentences} sentences`,
			"Keep one or two, and move the reasoning to the pull request.",
		);
	}
	return found;
};

const bodyProblems = (lines: ReadonlyArray<string>): Array<Problem> => {
	const found: Array<Problem> = [];
	if (lines[0]?.trim()) {
		found.push({
			rule: "No empty line after the subject",
			line: lines[0],
			fix: "Leave one, or git reads both lines as the subject.",
		});
	}

	const written = lines.filter((line) => line.trim() !== "");
	const lastBullet = written.findLastIndex((line) => line.startsWith("- "));
	for (const [index, line] of written.entries()) {
		if (ATTRIBUTION.test(line)) {
			found.push({ rule: "An attribution line", line, fix: "Remove it: commits here have none." });
			continue;
		}
		if (index > lastBullet && TRAILER.test(line)) continue;

		const reference = BARE_REFERENCE.exec(withoutCode(line))?.[0];
		if (reference !== undefined) {
			found.push({
				rule: `"${reference}" in the body, which GitHub shows as a link to an issue`,
				line,
				fix: 'Name an issue in a last line of its own, "Refs #12" (or Closes, Fixes). Write anything else without the #.',
			});
		}
		if (line.startsWith("- ")) found.push(...bulletProblems(line));
		else {
			found.push({
				rule: "A body line isn't a bullet",
				line,
				fix: 'Start it with "- ", or join it to the bullet it continues: each bullet is one line.',
			});
		}
	}

	const bullets = written.filter((line) => line.startsWith("- "));
	if (bullets.length > MAX_BULLETS) {
		found.push({
			rule: `The body has ${bullets.length} bullets, over ${MAX_BULLETS}`,
			line: bullets[MAX_BULLETS] ?? "",
			fix: "Join those about one topic, and leave out what the diff already shows.",
		});
	}
	return found;
};

/** Every rule `message` breaks; empty when it's sound. */
export const messageProblems = (message: string, vocabulary: Vocabulary): Array<Problem> => {
	if (isExempt(message)) return [];
	const [subject = "", ...body] = message.trimEnd().split("\n");
	return [...subjectProblems(subject, vocabulary), ...bodyProblems(body)];
};

/** Words in the body's bullets that look like the present tense, outside code and quotes. */
export const presentTenseWords = (message: string): Array<string> => {
	if (isExempt(message)) return [];
	const bullets = message.split("\n").filter((line) => line.startsWith("- "));
	return bullets.flatMap((line) => {
		const text = withoutCode(line).replace(/"[^"]*"|“[^”]*”/g, '"quote"');
		return text.match(PRESENT_TENSE) ?? [];
	});
};

const git = (...args: Array<string>): string =>
	execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Whether the commit being made is a merge, which git marks with MERGE_HEAD until it's done. */
const isMerging = (): boolean => {
	try {
		git("rev-parse", "--quiet", "--verify", "MERGE_HEAD");
		return true;
	} catch {
		return false;
	}
};

/** The message in `file`, as a list; empty when there's nothing to check. */
const messageFromHook = (file: string): Array<string> => {
	const message = withoutGitComments(readFileSync(file, "utf8"));
	// Git itself refuses an empty message. A fixup! is folded into its commit before the push.
	if (message === "" || /^(fixup|squash|amend)! /.test(message) || isMerging()) return [];
	return [message];
};

/** The messages of the commits in `head` that `base` doesn't have, oldest first, no merges. */
const messagesInRange = (base: string, head: string): Array<string> =>
	git("log", "--reverse", "--no-merges", "--format=%B%x00", `${base}..${head}`, "--")
		.split("\0")
		.map((message) => message.trim())
		.filter((message) => message !== "");

const messagesFromArguments = ([mode, first, second]: ReadonlyArray<string>): Array<string> => {
	if (mode === "--message" && first) return messageFromHook(first);
	if (mode === "--range" && first && second) return messagesInRange(first, second);
	throw new Error("Use --message <file> or --range <base> <head>.");
};

// import.meta.main, not a comparison with process.argv[1]: started through a symbolic link, the
// two paths differ and the check would pass without checking anything.
if (import.meta.main) {
	const settings = readFileSync(join(import.meta.dirname, "..", SETTINGS), "utf8");
	const vocabulary = readVocabulary(settings);
	const messages = messagesFromArguments(process.argv.slice(2));

	for (const message of messages) {
		const [subject] = message.split("\n");
		const problems = messageProblems(message, vocabulary);
		if (problems.length > 0) {
			const details = problems.map(
				({ rule, line, fix }) => `  ${rule}:\n    ${line}\n    → ${fix}`,
			);
			console.error(`✗ ${subject}\n${details.join("\n")}`);
			process.exitCode = 1;
		}
		const words = [...new Set(presentTenseWords(message))];
		if (words.length > 0) {
			console.error(
				`⚠ ${subject}\n  Maybe in the present tense: ${words.join(", ")}. Write the body in the past tense (only a warning).`,
			);
		}
	}
	if (process.exitCode !== 1)
		console.log(`Commit messages that follow the rules: ${messages.length}.`);
}
