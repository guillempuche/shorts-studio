// worktree-hook.sh: installing a new worktree's packages, and finding the tools for the session.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addWorktree, committedRepos, git } from "./test/git.ts";
import { placeProgram } from "./test/programs.ts";
import {
	CHECKOUT,
	type HookRun,
	makeFakes,
	nodeIs26,
	runHook,
	runHookInBackground,
} from "./test/worktree-hook.ts";

const newCheckout = committedRepos(CHECKOUT);

/** A fresh main checkout and worktree, for tests that install or write caches. */
const freshLane = (branch = "brand-look") => {
	const repo = newCheckout();
	const lane = addWorktree(repo, join(repo, ".claude", "worktrees", branch), branch);
	return { repo, lane, fakes: makeFakes() };
};

describe("worktree-hook.sh session-start: packages and tools", () => {
	it("should install a new worktree's packages with the Nix shell's Node", () => {
		// GIVEN a new worktree, Node 24 on PATH and Nix installed, as in a Codex session
		const { lane, fakes: f } = freshLane();

		// WHEN a session opens there
		const run = runHook({ from: lane, input: { cwd: lane, source: "startup" }, fakes: f });

		// THEN pnpm installed once, with the frozen lockfile, on Node 26, in the worktree
		const installs = f.calls().filter((call) => call.startsWith("pnpm"));
		expect(installs).toEqual([`pnpm install --frozen-lockfile node=v26.13.0 in=${lane}`]);
		expect(run.status).toBe(0);
	});

	it("should not install again until the lockfile changes", () => {
		// GIVEN a worktree whose packages the hook installed
		const { lane, fakes: f } = freshLane();
		const open = () => runHook({ from: lane, input: { cwd: lane, source: "resume" }, fakes: f });
		open();

		// WHEN a session opens again, then again after the lockfile changed
		open();
		const before = f.calls().filter((call) => call.startsWith("pnpm")).length;
		writeFileSync(join(lane, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# a new package\n");
		open();

		// THEN only the lockfile's change installed again
		expect(before).toBe(1);
		expect(f.calls().filter((call) => call.startsWith("pnpm"))).toHaveLength(2);
	});

	// A 1 s install, then the waiting session's 1 s polls: about 3 s here, more on a busy CI runner.
	it("should install once when two sessions open together", async () => {
		// GIVEN a new worktree and a slow install
		const { lane, fakes: f } = freshLane();
		const run: HookRun = {
			from: lane,
			input: { cwd: lane, source: "startup" },
			fakes: f,
			env: { FAKE_PNPM_SLEEP: "1" },
		};

		// WHEN two sessions open at the same moment
		await Promise.all([runHookInBackground(run), runHookInBackground(run)]);

		// THEN pnpm ran once
		expect(f.calls().filter((call) => call.startsWith("pnpm"))).toHaveLength(1);
	}, 15_000);

	it("should install once where mkdir says yes to both sessions", async () => {
		// GIVEN a new worktree, a slow install, and a mkdir that takes a folder that's there for a new
		// one, as Ubuntu 26.04's does when two run at once
		const { lane, fakes: f } = freshLane();
		const bin = join(f.root, "bin");
		placeProgram(join(bin, "mkdir"), '#!/bin/sh\nexec /bin/mkdir -p "$@"\n');
		const run: HookRun = {
			from: lane,
			input: { cwd: lane, source: "startup" },
			fakes: f,
			env: { PATH: [bin, nodeIs26(f).PATH].join(":"), FAKE_PNPM_SLEEP: "1" },
		};

		// WHEN two sessions open at the same moment
		await Promise.all([runHookInBackground(run), runHookInBackground(run)]);

		// THEN pnpm ran once
		expect(f.calls().filter((call) => call.startsWith("pnpm"))).toHaveLength(1);
	}, 15_000);

	it("should take over a lock left by a session that's gone", () => {
		// GIVEN a lock held by a process that no longer runs
		const { lane, fakes: f } = freshLane();
		const lock = join(git(lane, "rev-parse", "--absolute-git-dir"), "shorts-install.lock");
		const gone = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
		writeFileSync(lock, `${gone}\n`);

		// WHEN a session opens
		runHook({ from: lane, input: { cwd: lane, source: "startup" }, fakes: f });

		// THEN it installed anyway, and gave the lock back
		expect(f.calls().filter((call) => call.startsWith("pnpm"))).toHaveLength(1);
		expect(existsSync(lock)).toBe(false);
	});

	it("should name the log when the install fails, and still let the session open", () => {
		// GIVEN an install that fails
		const { lane, fakes: f } = freshLane();

		// WHEN a session opens
		const run = runHook({
			from: lane,
			input: { cwd: lane, source: "startup" },
			fakes: f,
			env: { FAKE_PNPM_FAIL: "1" },
		});

		// THEN the hook succeeds, and names the log holding the reason
		expect(run.status).toBe(0);
		const log = /see (.+shorts-worktree-install\.log)/.exec(run.stdout)?.[1];
		expect(log).toBeDefined();
		expect(readFileSync(log ?? "", "utf8")).toContain("no network");
	});

	it("should say how to install when there's neither Node 26 nor Nix", () => {
		// GIVEN a new worktree, Node 24 and no Nix
		const { lane, fakes: f } = freshLane();

		// WHEN a session opens
		const run = runHook({
			from: lane,
			input: { cwd: lane, source: "startup" },
			fakes: f,
			nix: false,
		});

		// THEN nothing was installed, and the line says how, without a Nix command it can't run
		expect(f.calls().filter((call) => call.startsWith("pnpm"))).toEqual([]);
		expect(run.stdout).toContain("Install Nix");
		expect(run.stdout).not.toContain("nix develop");
		expect(run.status).toBe(0);
	});

	it("should give Claude's shell only the four tools' folders, once", () => {
		// GIVEN a Claude Code session's environment file
		const { lane, fakes: f } = freshLane();
		const envFile = join(f.root, "claude-env");
		writeFileSync(envFile, "");
		const open = () =>
			runHook({
				from: lane,
				input: { cwd: lane, source: "startup" },
				fakes: f,
				env: { CLAUDE_ENV_FILE: envFile },
			});

		// WHEN the session opens, then resumes
		open();
		open();

		// THEN the file holds one line putting the tools' folder first, and nothing else from Nix
		expect(readFileSync(envFile, "utf8")).toBe(`export PATH="${f.tools}:$PATH"\n`);
	});

	it("should share the toolchain between worktrees, and work it out again when the flake changes", () => {
		// GIVEN two worktrees of one repository
		const { repo, lane, fakes: f } = freshLane();
		const second = addWorktree(repo, join(repo, ".claude", "worktrees", "second"), "second");
		const nixCalls = () => f.calls().filter((call) => call.startsWith("nix")).length;

		// WHEN sessions open in both, then in one after its flake.lock changed
		runHook({ from: lane, input: { cwd: lane, source: "startup" }, fakes: f });
		runHook({ from: second, input: { cwd: second, source: "startup" }, fakes: f });
		const afterTwo = nixCalls();
		writeFileSync(join(second, "flake.lock"), '{"changed":true}\n');
		runHook({ from: second, input: { cwd: second, source: "startup" }, fakes: f });

		// THEN Nix was asked once for both, and again after the change
		expect(afterTwo).toBe(1);
		expect(nixCalls()).toBe(2);
	});

	it("should work the toolchain out again when a cached folder is gone", () => {
		// GIVEN a cached toolchain whose folder was garbage-collected
		const { lane, fakes: f } = freshLane();
		runHook({ from: lane, input: { cwd: lane, source: "startup" }, fakes: f });
		const cache = join(
			git(lane, "rev-parse", "--path-format=absolute", "--git-common-dir"),
			"shorts-devshell-path",
		);
		writeFileSync(cache, readFileSync(cache, "utf8").replace(f.tools, join(f.root, "gone")));

		// WHEN a session opens again
		runHook({ from: lane, input: { cwd: lane, source: "resume" }, fakes: f });

		// THEN Nix was asked again
		expect(f.calls().filter((call) => call.startsWith("nix"))).toHaveLength(2);
	});

	it("should leave PATH alone when Node 26 is already first", () => {
		// GIVEN Node 26 first on PATH and a Claude Code environment file
		const { lane, fakes: f } = freshLane();
		const envFile = join(f.root, "claude-env");
		writeFileSync(envFile, "");

		// WHEN a session opens
		runHook({
			from: lane,
			input: { cwd: lane, source: "startup" },
			fakes: f,
			env: { ...nodeIs26(f), CLAUDE_ENV_FILE: envFile },
		});

		// THEN Nix wasn't asked and nothing was written
		expect(f.calls().filter((call) => call.startsWith("nix"))).toEqual([]);
		expect(readFileSync(envFile, "utf8")).toBe("");
	});

	it("should find Nix at its default profile when PATH doesn't have it", () => {
		// GIVEN Nix only at the default profile's path, as in a GUI app's hook
		const { lane, fakes: f } = freshLane();

		// WHEN a session opens
		runHook({
			from: lane,
			input: { cwd: lane, source: "startup" },
			fakes: f,
			nix: false,
			env: { WORKTREE_HOOK_NIX: join(f.nixDir, "nix") },
		});

		// THEN the install ran on the Nix shell's Node
		expect(f.calls().filter((call) => call.startsWith("pnpm"))).toEqual([
			`pnpm install --frozen-lockfile node=v26.13.0 in=${lane}`,
		]);
	});

	it("should print the line again after compaction, without installing or asking Nix", () => {
		// GIVEN a new worktree
		const { lane, fakes: f } = freshLane();

		// WHEN its session's context is compacted
		const run = runHook({ from: lane, input: { cwd: lane, source: "compact" }, fakes: f });

		// THEN the line is back and nothing ran
		expect(run.stdout).toContain(".sandbox");
		expect(f.calls()).toEqual([]);
	});
});
