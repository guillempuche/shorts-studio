// Asks the person at this machine to confirm one of their decisions (approving a script, reviewing
// a draft), outside the shell that ran the command. On a Mac at its screen that's a system dialog,
// which typing into a terminal can't answer; elsewhere, or over SSH, a typed "yes".

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { Effect } from "effect";
import type { Decision } from "../application/run-context.ts";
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

type Run = (
	file: string,
	args: ReadonlyArray<string>,
	options: { readonly signal: AbortSignal },
) => Promise<RunResult>;

/** The dialog's answer, or undefined when it couldn't be shown (no screen, no osascript). */
export const dialogAnswer = (run: Run, question: string): Effect.Effect<Decision | undefined> =>
	Effect.tryPromise((signal) =>
		run("osascript", [...DIALOG_SCRIPT.flatMap((line) => ["-e", line]), question], { signal }),
	).pipe(
		Effect.map((result): Decision | undefined => {
			// Cancel ends the script with error -128; giving up answers with no button.
			if (result.code !== 0) return /-128/.test(result.stderr) ? "no" : undefined;
			return /button returned:Confirm/.test(result.stdout) && !/gave up:true/.test(result.stdout)
				? "yes"
				: "no";
		}),
		Effect.orElseSucceed(() => undefined),
	);

/** The streams a typed answer goes through: the terminal's own, except in tests. */
interface Terminal {
	readonly input: Readable;
	readonly output: Writable;
}

/** Asks on stderr and reads one line from stdin: only "yes" confirms. Interrupted, it stops reading. */
export const terminalAnswer = (
	question: string,
	{ input, output }: Terminal = { input: process.stdin, output: process.stderr },
): Effect.Effect<Decision> =>
	Effect.callback((resume) => {
		output.write(`${question}\nType yes to confirm: `);
		// An input that already ended (Ctrl-D at an earlier question) never says so again, so waiting
		// for it would hang.
		if (input.readableEnded) return resume(Effect.succeed("no"));

		const lines = createInterface({ input, terminal: false });
		let decision: Decision = "no";
		// Closing also pauses the input, so it no longer keeps the process alive.
		const stop = () => lines.close();
		lines.once("line", (line) => {
			if (line.trim().toLowerCase() === "yes") decision = "yes";
			stop();
		});
		// Answered last, once the input is let go: the next question may start reading it at once.
		lines.once("close", () => resume(Effect.succeed(decision)));
		return Effect.sync(stop);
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
		readonly run: Run;
		readonly ask: (question: string) => Effect.Effect<Decision>;
	}) =>
	(question: string): Effect.Effect<Decision> => {
		const overSsh = Boolean(deps.env["SSH_CONNECTION"] || deps.env["SSH_TTY"]);
		if (deps.platform !== "darwin" || overSsh) return deps.ask(question);
		return Effect.flatMap(dialogAnswer(deps.run, question), (answer) =>
			answer === undefined ? deps.ask(question) : Effect.succeed(answer),
		);
	};
