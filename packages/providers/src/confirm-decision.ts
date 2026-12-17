// Asks the person at this machine to confirm one of their decisions (approving a script, reviewing
// a draft), outside the shell that ran the command. On a Mac at its screen that's a system dialog,
// which typing into a terminal can't answer; elsewhere, or over SSH, a typed "yes".

import { createInterface } from "node:readline";
import type { Decision } from "@shorts-studio/usecases/run-context";
import type { RunResult } from "./process.ts";

/** How long the dialog waits before it counts as a no. */
const DIALOG_SECONDS = 300;

// The question goes in as the script's argument, never inside the script, so quotes or anything
// else a note holds can't change what runs.
const DIALOG_SCRIPT = [
	"on run argv",
	`display dialog (item 1 of argv) with title "shorts-studio" buttons {"Cancel", "Confirm"} default button "Cancel" cancel button "Cancel" with icon caution giving up after ${DIALOG_SECONDS}`,
	"end run",
];

/** The dialog's answer, or undefined when it couldn't be shown (no screen, no osascript). */
export const dialogAnswer = async (
	run: (file: string, args: ReadonlyArray<string>) => Promise<RunResult>,
	question: string,
): Promise<Decision | undefined> => {
	let result: RunResult;
	try {
		result = await run("osascript", [...DIALOG_SCRIPT.flatMap((line) => ["-e", line]), question]);
	} catch {
		return undefined;
	}
	// Cancel ends the script with error -128; giving up answers with no button.
	if (result.code !== 0) return /-128/.test(result.stderr) ? "no" : undefined;
	return /button returned:Confirm/.test(result.stdout) && !/gave up:true/.test(result.stdout)
		? "yes"
		: "no";
};

/** Asks on stderr and reads one line from stdin: only "yes" confirms. */
export const terminalAnswer = (question: string): Promise<Decision> =>
	new Promise((resolve) => {
		const lines = createInterface({ input: process.stdin, terminal: false });
		let answered = false;
		const answer = (decision: Decision) => {
			// Closing the reader below fires "close", which would answer a second time.
			if (answered) return;
			answered = true;
			lines.close();
			// Paused, stdin no longer keeps the process alive once the command is done.
			process.stdin.pause();
			resolve(decision);
		};
		process.stderr.write(`${question}\nType yes to confirm: `);
		lines.once("line", (line) => answer(line.trim().toLowerCase() === "yes" ? "yes" : "no"));
		lines.once("close", () => answer("no"));
	});

/**
 * The way this machine asks: the dialog on macOS outside an SSH session, else (or when it can't
 * open) the terminal. Setting an SSH variable by hand to skip the dialog is a deliberate act,
 * not what a loose prompt leads an agent to.
 */
export const confirmDecisionWith =
	(deps: {
		readonly platform: NodeJS.Platform;
		readonly env: NodeJS.ProcessEnv;
		readonly run: (file: string, args: ReadonlyArray<string>) => Promise<RunResult>;
		readonly ask: (question: string) => Promise<Decision>;
	}) =>
	async (question: string): Promise<Decision> => {
		const overSsh = Boolean(deps.env["SSH_CONNECTION"] || deps.env["SSH_TTY"]);
		if (deps.platform === "darwin" && !overSsh) {
			const answer = await dialogAnswer(deps.run, question);
			if (answer !== undefined) return answer;
		}
		return deps.ask(question);
	};
