// Running an external program (ffmpeg, ffprobe), and stopping it when its work is abandoned.
//
// Plain `spawn`, not Effect's process spawner: docs/architecture.md#key-decisions says why.

import { spawn } from "node:child_process";
import type { Writable } from "node:stream";

/** How long a process gets to exit after SIGTERM before it is sent SIGKILL. */
export const LET_GO_TIMEOUT_MS = 5_000;

/**
 * Stops a process when its work is abandoned: first ask (SIGTERM), then force (SIGKILL).
 * Returns a function to call once the process has ended, so neither the abort listener nor the
 * pending kill outlives it.
 *
 * Don't also pass the same signal to `spawn`: Node would then send its own SIGTERM, with no
 * SIGKILL to follow if the program ignores it.
 */
export function stopWhenAborted(
	proc: { kill: (signal: NodeJS.Signals) => boolean },
	signal: AbortSignal | undefined,
	afterMs: number = LET_GO_TIMEOUT_MS,
): () => void {
	let pendingKill: NodeJS.Timeout | undefined;
	const stop = (): void => {
		proc.kill("SIGTERM");
		pendingKill = setTimeout(() => proc.kill("SIGKILL"), afterMs);
		pendingKill.unref?.();
	};
	if (signal?.aborted === true) stop();
	else signal?.addEventListener("abort", stop, { once: true });
	return () => {
		if (pendingKill !== undefined) clearTimeout(pendingKill);
		signal?.removeEventListener("abort", stop);
	};
}

export interface RunResult {
	readonly code: number | null;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs a program to completion and collects its output. Rejects only if it can't start. */
export const runProcess = (
	file: string,
	args: ReadonlyArray<string>,
	options: {
		readonly signal?: AbortSignal;
		readonly cwd?: string;
		/** The program's whole environment; this process's own without it. */
		readonly env?: NodeJS.ProcessEnv;
	} = {},
): Promise<RunResult> =>
	new Promise((resolve, reject) => {
		const proc = spawn(file, [...args], {
			cwd: options.cwd,
			env: options.env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		const release = stopWhenAborted(proc, options.signal);
		let stdout = "";
		let stderr = "";
		// Decoded by the stream, so a character split across two chunks (é in a path) stays whole.
		proc.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
		});
		proc.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr += chunk;
		});
		proc.on("error", (error) => {
			// Only a program that never started ends here. A started one also emits `error` when a
			// kill fails, and is answered on `close`, so its pending SIGKILL isn't cancelled early.
			if (proc.pid !== undefined) return;
			release();
			reject(error);
		});
		proc.on("close", (code) => {
			release();
			resolve({ code, stdout, stderr });
		});
	});

/** How much of a piped program's stderr is kept: the reason it failed is at the end. */
const STDERR_TAIL_CHARS = 8_000;

/** A running program that reads what is written to `stdin`. */
export interface PipedProcess {
	readonly stdin: Writable;
	/** Settles once the program has exited and its output is closed. */
	readonly exited: Promise<{ readonly code: number | null; readonly stderrTail: string }>;
	/** Asks the program to stop (SIGTERM), then forces it (SIGKILL). */
	readonly stop: () => void;
}

/**
 * Starts a program with its stdin open for writing. Rejects only if it can't start.
 *
 * Its stderr is read the whole time, keeping only the end, so a talkative program never blocks
 * on a full pipe while this side waits to write. Its stdout is ignored.
 */
export const startPiped = (
	file: string,
	args: ReadonlyArray<string>,
	options: { readonly cwd?: string } = {},
): Promise<PipedProcess> =>
	new Promise((started, failedToStart) => {
		const proc = spawn(file, [...args], { cwd: options.cwd, stdio: ["pipe", "ignore", "pipe"] });
		const abort = new AbortController();
		const release = stopWhenAborted(proc, abort.signal);
		// A program that exits before reading everything closes the pipe: writing then raises
		// EPIPE here. Its exit code says whether that was a failure, so the error is not one.
		proc.stdin.on("error", () => {});
		let stderrTail = "";
		proc.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS);
		});
		const exited = new Promise<{ code: number | null; stderrTail: string }>((resolve) =>
			proc.on("close", (code) => {
				release();
				resolve({ code, stderrTail });
			}),
		);
		proc.on("error", (error) => {
			// As in runProcess: only a program that never started ends here.
			if (proc.pid !== undefined) return;
			release();
			failedToStart(error);
		});
		proc.on("spawn", () => started({ stdin: proc.stdin, exited, stop: () => abort.abort() }));
	});

/** Runs a program for a check; undefined when it can't even start (not installed). */
export const tryRun = async (
	ctx: { readonly run: (file: string, args: ReadonlyArray<string>) => Promise<RunResult> },
	file: string,
	args: ReadonlyArray<string>,
): Promise<RunResult | undefined> => {
	try {
		return await ctx.run(file, args);
	} catch {
		return undefined;
	}
};

export const firstLine = (text: string): string => text.split("\n")[0]?.trim() ?? "";
