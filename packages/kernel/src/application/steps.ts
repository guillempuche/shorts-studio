// Building next steps, for results and errors alike. Kept apart from
// packages/usecases/src/operations/post.ts, which imports the manifest's store, so the store, the
// inputs and the ledger can build steps too.

import type { NextStep } from "../domain/next-step.ts";
import { commandPath, flagName } from "./command-names.ts";

/** A tool argument: a beat number goes to MCP as a number, and to the terminal as a word. */
type Arg = string | number | boolean;

/** A value the agent fills in before running the step, such as `<final.mp4>`. */
const PLACEHOLDER = /^<[^<>]+>$/;

/**
 * `value` as one shell word: as it is when that's safe, else in single quotes. A placeholder stays
 * as written, so it still reads as one.
 */
export const shellWord = (value: string): string =>
	/^[\w@%+=:,./-]+$/.test(value) || PLACEHOLDER.test(value)
		? value
		: `'${value.replaceAll("'", "'\\''")}'`;

/** The terminal command for a tool call: `image_generate { post, dryRun }` → `image generate --post … --dry-run`. */
export const cliOf = (tool: string, args: Readonly<Record<string, Arg>>): string =>
	[
		...commandPath(tool),
		...Object.entries(args).flatMap(([key, value]) =>
			value === true
				? [`--${flagName(key)}`]
				: value === false
					? []
					: [`--${flagName(key)}`, shellWord(String(value))],
		),
	].join(" ");

/** A command's input as a step's arguments: the flags it was given, without those left out. */
export const definedArgs = (
	input: Readonly<Record<string, Arg | undefined>>,
): Readonly<Record<string, Arg>> =>
	Object.fromEntries(
		Object.entries(input).filter((entry): entry is [string, Arg] => entry[1] !== undefined),
	);

interface StepOptions {
	readonly note?: string;
	readonly or?: boolean;
	/**
	 * The real run of a spending command: `yes: true` goes last in its arguments, so the MCP call
	 * confirms it and the command ends in `--yes`.
	 */
	readonly yes?: boolean;
	/** The user's decision it asks for, as the command that records it. */
	readonly decision?: string;
}

/** An agent's step: an MCP tool call and the same command for the terminal. */
export const agentStep = (
	tool: string,
	args: Readonly<Record<string, Arg>>,
	{ note, or, yes = false, decision }: StepOptions = {},
): NextStep => {
	const callArgs = yes ? { ...args, yes: true } : args;
	const fill = Object.entries(args)
		.filter(([, value]) => typeof value === "string" && PLACEHOLDER.test(value))
		.map(([key]) => key);
	return {
		by: "agent",
		...(or ? { or } : {}),
		cli: cliOf(tool, callArgs),
		tool,
		args: { ...callArgs },
		...(fill.length === 0 ? {} : { fill }),
		...(note === undefined ? {} : { note }),
		...(decision === undefined ? {} : { decision }),
	};
};

/**
 * `command` as the user types it, with the program's name. Without it, macOS runs its own `script`
 * for `script approve`.
 */
export const typed = (command: string): string => `shorts-studio ${command}`;

/** A step for the user to take, such as an approval, which no agent can run. */
export const userStep = (command: string | undefined, note?: string): NextStep => ({
	by: "user",
	...(command === undefined ? {} : { cli: typed(command) }),
	...(note === undefined ? {} : { note }),
});

/** How `beat set --beats` takes each beat, for fixes and notes. */
export const BEAT_ITEM = '[{"beat": 0, "moment": "hook", "prompt": "a red door"}, …]';

/** A step with nothing to run, such as applying review notes. */
export const agentNote = (note: string): NextStep => ({ by: "agent", note });
