// What OpenCode runs around a session in this repository, where Claude Code has its SessionStart
// hook and Codex its setup script: OpenCode has no hooks of its own, so its plugin
// (.opencode/plugins/shorts-studio.ts) does the same. It runs scripts/worktree-hook.sh once for the
// folder OpenCode opened, tells the agent the lines it prints, and puts the Nix shell's tools first
// on the agent's shell PATH. Written in OpenCode 1.x's plugin shape (@opencode-ai/plugin), and
// tested without OpenCode.

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What scripts/worktree-hook.sh left: the lines for the agent, and the folders to put first on PATH. */
export type Prepared = { readonly lines: string; readonly tools: string | undefined };

/** Runs the hook script in `directory`, giving it `envFile` as Claude Code's CLAUDE_ENV_FILE; resolves to what it printed. The tests pass their own. */
export type RunHook = (directory: string, envFile: string) => Promise<string>;

/** The two hooks the plugin registers, as @opencode-ai/plugin's Hooks types them. */
export type Hooks = {
	readonly "experimental.chat.system.transform": (
		input: unknown,
		output: { system: string[] },
	) => Promise<void>;
	readonly "shell.env": (input: unknown, output: { env: Record<string, string> }) => Promise<void>;
};

// As long as Claude Code's and Codex's hooks wait for it; installing a worktree's packages is
// most of it.
const HOOK_TIMEOUT_MS = 600_000;

/** Runs `script` with `sh`, as Claude Code's hook does, never reading standard input. */
export const runScript =
	(script: string): RunHook =>
	(directory, envFile) =>
		new Promise((resolve, reject) => {
			const child = spawn("sh", [script, "session-start", "--opencode"], {
				cwd: directory,
				env: { ...process.env, CLAUDE_ENV_FILE: envFile },
				stdio: ["ignore", "pipe", "ignore"],
			});
			let stdout = "";
			child.stdout.setEncoding("utf8");
			child.stdout.on("data", (chunk: string) => {
				stdout += chunk;
			});
			child.on("error", reject);
			child.on("close", () => resolve(stdout));
		});

// The line the script writes for Claude Code's shell: export PATH="<folders>:$PATH".
const PATH_LINE = /^export PATH="(.+):\$PATH"$/m;

/** Runs the hook and reads what it left, using a folder made inside `temp` for its env file. Never fails: a session opens even when the hook can't run. */
export const prepare = async (
	directory: string,
	run: RunHook,
	{ timeoutMs = HOOK_TIMEOUT_MS, temp = tmpdir() }: { timeoutMs?: number; temp?: string } = {},
): Promise<Prepared> => {
	let folder: string | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<undefined>((resolve) => {
		timer = setTimeout(() => resolve(undefined), timeoutMs);
	});
	// Everything inside the try: OpenCode fails every turn whose system.transform hook throws.
	try {
		folder = await mkdtemp(join(temp, "shorts-opencode-"));
		const envFile = join(folder, "env");
		const lines = await Promise.race([run(directory, envFile), timedOut]);
		if (lines === undefined) {
			return {
				lines:
					"This checkout is still being prepared: run pnpm install once scripts/worktree-hook.sh is done.",
				tools: undefined,
			};
		}
		const written = await readFile(envFile, "utf8").catch(() => "");
		return { lines: lines.trim(), tools: PATH_LINE.exec(written)?.[1] };
	} catch {
		return { lines: "", tools: undefined };
	} finally {
		clearTimeout(timer);
		if (folder !== undefined) await rm(folder, { recursive: true, force: true }).catch(() => {});
	}
};

/** The plugin's hooks for the folder OpenCode opened. The hook runs once, when the plugin loads; each turn and each shell command waits for it. */
export const hooks = (directory: string, run: RunHook): Hooks => {
	const prepared = prepare(directory, run);
	return {
		// Before each turn, so the lines come back after compaction too, as Claude Code's do.
		"experimental.chat.system.transform": async (_input, output) => {
			const { lines } = await prepared;
			if (lines !== "") output.system.push(lines);
		},
		"shell.env": async (_input, output) => {
			const { tools } = await prepared;
			if (tools === undefined) return;
			const rest = output.env["PATH"] ?? process.env["PATH"] ?? "";
			output.env["PATH"] = rest === "" ? tools : `${tools}:${rest}`;
		},
	};
};
