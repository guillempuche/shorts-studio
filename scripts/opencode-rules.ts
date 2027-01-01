// Keeps the rules of opencode.jsonc in every mode of OpenCode 2.x. A client such as T3 Code adds its
// own rules after the repository's, and the last rule that matches wins: its Full access allows
// everything, so a paid step ran without a question. OpenCode 2.x asks a plugin after all the rules,
// so this reads the repository's again and puts back each refusal and each question. OpenCode 1.x has
// no such step, and refuses a config with the `policies` 2.x has for this. Tested without OpenCode.

import { readFile } from "node:fs/promises";

type Effect = "allow" | "ask" | "deny";

/** The `permission` part of opencode.jsonc: one answer for a tool, or one for each pattern of what it is asked to do. */
export type Rules = Readonly<Record<string, Effect | Readonly<Record<string, Effect>>>>;

/** What OpenCode 2.x is about to decide, as its plugins get it. `resources` are what the call touches: for the shell, each command of the line. */
export type Evaluation = {
	readonly action: string;
	readonly resources: readonly string[];
	effect: Effect;
	/** Why it asks. The auto-rules plugin, which comes after, leaves a question that has one. */
	message?: string;
};

/** The part of OpenCode 2.x's plugin context this uses, written by hand from @opencode/plugin. */
export type Context = {
	readonly permission: {
		hook(name: "evaluate", callback: (event: Evaluation) => Promise<void>): Promise<unknown>;
	};
};

// OpenCode 1.x's name for a tool, by the one 2.x gives it.
const NAMES: Readonly<Record<string, string>> = { shell: "bash" };

// `*` is any text, line breaks included, and the rest is literal, which is all opencode.jsonc uses.
// Capitals don't matter: macOS opens the same file, and runs the same program, either way.
const matches = (pattern: string, text: string) =>
	new RegExp(
		`^${pattern
			.split("*")
			.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join(".*")}$`,
		"is",
	).test(text);

const ruleFor = (rules: Rules, action: string, resource: string): Effect => {
	const rule = rules[NAMES[action] ?? action];
	if (rule === undefined) return "allow";
	if (typeof rule === "string") return rule;
	return Object.entries(rule).findLast(([pattern]) => matches(pattern, resource))?.[1] ?? "allow";
};

// A command's words as the program gets them, without its options: the rules name a command by its
// words, and `image  generate`, `'image' generate` and `--json image generate` all run the same one.
const wordsOf = (command: string) =>
	command
		.replace(/["'\\]/g, "")
		.split(/\s+/)
		.filter((word) => word !== "" && !word.startsWith("-"));

// How this repository's CLI is started: the program, its source, or `pnpm cli`.
const PROGRAM = /(^|\/)(shorts-studio|main\.ts|cli)$/i;

// Whether the shell still has to work out which of the CLI's commands this is, as in
// `shorts-studio image $step`.
const hidesItsCommand = (words: ReadonlyArray<string>) => {
	const program = words.findIndex((word) => PROGRAM.test(word));
	return (
		program !== -1 && words.slice(program + 1, program + 3).some((word) => /[$`*?{]/.test(word))
	);
};

const answersFor = (rules: Rules, action: string, resource: string): ReadonlyArray<Effect> => {
	const asWritten = ruleFor(rules, action, resource);
	if (action !== "shell") return [asWritten];
	const words = wordsOf(resource);
	return [
		asWritten,
		ruleFor(rules, action, words.join(" ")),
		hidesItsCommand(words) ? "ask" : "allow",
	];
};

/** What the repository's rules say of a call: a refusal of any of its parts wins over a question, and a question over nothing. */
export const answer = (
	rules: Rules,
	{ action, resources }: Pick<Evaluation, "action" | "resources">,
): Effect => {
	const answers = resources.flatMap((resource) => answersFor(rules, action, resource));
	if (answers.includes("deny")) return "deny";
	return answers.includes("ask") ? "ask" : "allow";
};

/** The rules in the text of an opencode.jsonc whose comments have lines of their own, as this repository's do. */
export const rulesIn = (text: string): Rules =>
	(JSON.parse(text.replace(/^\s*\/\/.*$/gm, "")) as { permission: Rules }).permission;

/** Registers the check with OpenCode 2.x. It only ever makes a decision stricter. A file it can't read stops the plugin from loading, which OpenCode shows, instead of leaving the rules off in silence. */
export const keepRules = async (context: Context, file: string): Promise<void> => {
	const rules = rulesIn(await readFile(file, "utf8"));
	await context.permission.hook("evaluate", async (event) => {
		const decided = answer(rules, event);
		if (decided === "deny") event.effect = "deny";
		if (decided === "ask" && event.effect !== "deny") {
			event.effect = "ask";
			event.message ??= "This repository's opencode.jsonc asks before this.";
		}
	});
};
