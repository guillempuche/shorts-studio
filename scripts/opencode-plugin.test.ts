import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hooks, prepare, type RunHook } from "./opencode-plugin.ts";

/** A stand-in for scripts/worktree-hook.sh: prints `lines`, and writes `pathLine` to the env file when given. Counts its runs. */
const fakeHook = (lines: string, pathLine?: string) => {
	const runs: string[] = [];
	const run: RunHook = async (directory, envFile) => {
		runs.push(directory);
		if (pathLine !== undefined) await writeFile(envFile, `${pathLine}\n`);
		return lines;
	};
	return { run, runs };
};

const turn = async (plugin: ReturnType<typeof hooks>) => {
	const output = { system: ["base prompt"] };
	await plugin["experimental.chat.system.transform"]({}, output);
	return output.system;
};

const shell = async (plugin: ReturnType<typeof hooks>, path = "/usr/bin:/bin") => {
	const output = { env: { PATH: path } as Record<string, string> };
	await plugin["shell.env"]({}, output);
	return output.env["PATH"];
};

describe("OpenCode plugin", () => {
	it("should tell the agent the hook's lines before each turn", async () => {
		// GIVEN a hook that prints the worktree's lines
		const { run } = fakeHook(
			"shorts-studio worktree: sandbox.\nOpenSpec change x: 1/2 tasks done.\n",
		);
		const plugin = hooks("/checkout", run);

		// WHEN two turns start
		const first = await turn(plugin);
		const second = await turn(plugin);

		// THEN both get the lines after the base prompt
		expect(first).toEqual([
			"base prompt",
			"shorts-studio worktree: sandbox.\nOpenSpec change x: 1/2 tasks done.",
		]);
		expect(second).toEqual(first);
	});

	it("should run the hook once, in the folder OpenCode opened", async () => {
		// GIVEN a plugin loaded for a folder
		const { run, runs } = fakeHook("line");
		const plugin = hooks("/checkout/.claude/worktrees/lane", run);

		// WHEN several turns and shell commands start
		await Promise.all([turn(plugin), turn(plugin), shell(plugin)]);

		// THEN the hook ran once, there
		expect(runs).toEqual(["/checkout/.claude/worktrees/lane"]);
	});

	it("should put the dev shell's tools first on the shell's PATH", async () => {
		// GIVEN a hook that writes Claude Code's PATH line
		const { run } = fakeHook(
			"line",
			'export PATH="/nix/store/a-node/bin:/nix/store/b-ffmpeg/bin:$PATH"',
		);
		const plugin = hooks("/checkout", run);

		// WHEN a shell command starts
		const path = await shell(plugin);

		// THEN the tools come before the rest of PATH
		expect(path).toBe("/nix/store/a-node/bin:/nix/store/b-ffmpeg/bin:/usr/bin:/bin");
	});

	it("should leave PATH alone when the hook gives no tools", async () => {
		// GIVEN a hook that writes nothing to the env file, as when Node 26 is already first
		const { run } = fakeHook("line");
		const plugin = hooks("/checkout", run);

		// WHEN a shell command starts
		const path = await shell(plugin);

		// THEN PATH is unchanged
		expect(path).toBe("/usr/bin:/bin");
	});

	it("should let the session go on when the hook can't run", async () => {
		// GIVEN a hook that fails to start
		const run: RunHook = () => Promise.reject(new Error("sh: not found"));
		const plugin = hooks("/checkout", run);

		// WHEN a turn and a shell command start
		const system = await turn(plugin);
		const path = await shell(plugin);

		// THEN nothing is added and nothing fails
		expect(system).toEqual(["base prompt"]);
		expect(path).toBe("/usr/bin:/bin");
	});

	it("should let the session go on when no temporary folder can be made", async () => {
		// GIVEN a temporary folder that doesn't exist
		const { run, runs } = fakeHook("line");

		// WHEN the plugin prepares the checkout there
		const prepared = await prepare("/checkout", run, {
			temp: join(tmpdir(), `shorts-opencode-missing-${process.pid}`, "deeper"),
		});

		// THEN it resolves with nothing to add, without running the hook
		expect(prepared).toEqual({ lines: "", tools: undefined });
		expect(runs).toEqual([]);
	});

	it("should say the checkout is still being prepared when the hook takes too long", async () => {
		// GIVEN a hook that never finishes
		const run: RunHook = () => new Promise(() => {});

		// WHEN its time runs out
		const prepared = await prepare("/checkout", run, { timeoutMs: 10 });

		// THEN the agent hears that the checkout isn't ready yet
		expect(prepared.lines).toContain("still being prepared");
		expect(prepared.tools).toBeUndefined();
	});
});
