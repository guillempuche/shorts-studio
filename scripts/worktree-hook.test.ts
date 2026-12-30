// worktree-hook.sh: what it tells a session that opens, and which tool calls it refuses.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { addWorktree, committedRepos, git, makeRepo, tempFolder, writeFiles } from "./test/git.ts";
import { CHECKOUT, type Fakes, makeFakes, nodeIs26, runHook } from "./test/worktree-hook.ts";

// Before the `beforeAll` below: this registers its own, which makes the repository that one copies.
const newCheckout = committedRepos(CHECKOUT);

/** A main checkout with worktrees on the branches the hook has to recognise. */
let main: string;
let lanes: Record<"named" | "desktop" | "other" | "detached" | "old", string>;
let fakes: Fakes;

beforeAll(() => {
	fakes = makeFakes();
	main = newCheckout();
	const at = (name: string) => join(main, ".claude", "worktrees", name);
	lanes = {
		named: addWorktree(main, at("brand-look"), "brand-look"),
		desktop: addWorktree(main, at("bright-fox"), "claude/brand-look-x7f2"),
		other: addWorktree(main, at("other"), "feature-zzz"),
		detached: at("detached"),
		old: addWorktree(main, at("old"), "renderer-text-layers"),
	};
	git(main, "worktree", "add", "-q", "--detach", lanes.detached);
	// A checkout from before the sandbox existed: the hook looks for the file, not in the history.
	rmSync(join(lanes.old, "scripts/dev-sandbox.sh"));
	// Every lane already has its packages, so the line tests below don't install.
	for (const lane of Object.values(lanes)) {
		writeFiles(lane, { "node_modules/.modules.yaml": "ok\n" });
	}
});

describe("worktree-hook.sh session-start: what it says", () => {
	it("should print nothing outside a git checkout", () => {
		// GIVEN a folder that isn't a git checkout
		const loose = tempFolder();

		// WHEN a session opens there
		const run = runHook({ from: loose, input: { cwd: loose, source: "startup" }, fakes });

		// THEN the hook is silent and succeeds
		expect(run.status).toBe(0);
		expect(run.stdout).toBe("");
	});

	it("should tell a main checkout session that it works on real posts", () => {
		// GIVEN the main checkout
		// WHEN a session opens there
		const run = runHook({
			from: main,
			input: { cwd: main, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the first line says so and points to worktrees
		const first = run.stdout.split("\n")[0];
		expect(first).toContain("main checkout");
		expect(first).toContain("real posts");
		expect(run.stdout).toContain("docs/worktrees.md");
		expect(run.status).toBe(0);
	});

	it("should name the sandbox, the change, its tasks and what it builds on", () => {
		// GIVEN a worktree on a branch named after an open change
		// WHEN a session opens there
		const run = runHook({
			from: lanes.named,
			input: { cwd: lanes.named, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the first line names the sandbox and the refused MCP tools
		const [first, ...rest] = run.stdout.trim().split("\n");
		expect(first).toContain("worktree");
		expect(first).toContain(".sandbox");
		expect(first).toContain("MCP tools are refused");
		// AND another line gives the change, its tasks done (only a box holding x counts), and the
		// status of each change it builds on
		const change = rest.join("\n");
		expect(change).toContain("brand-look");
		expect(change).toContain("2/4 tasks done");
		expect(change).toContain("renderer-text-layers (open)");
		expect(change).toContain("carousel (unknown)");
		expect(change).toContain("old-thing (archived)");
	});

	it("should find the change in a desktop session's branch", () => {
		// GIVEN a worktree on claude/<change>-<suffix>, as the desktop app names them
		// WHEN a session opens there
		const run = runHook({
			from: lanes.desktop,
			input: { cwd: lanes.desktop, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the change is found
		expect(run.stdout).toContain("OpenSpec change brand-look");
	});

	it("should say when the branch matches no open change", () => {
		// GIVEN a worktree whose branch names no change
		// WHEN a session opens there
		const run = runHook({
			from: lanes.other,
			input: { cwd: lanes.other, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the line says so, naming the branch
		expect(run.stdout).toContain("feature-zzz matches no open OpenSpec change");
		expect(run.status).toBe(0);
	});

	it("should give the command to start a branch on a detached HEAD", () => {
		// GIVEN a worktree on a detached HEAD
		// WHEN a session opens there
		const run = runHook({
			from: lanes.detached,
			input: { cwd: lanes.detached, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN it says so and gives the command
		expect(run.stdout).toContain("detached HEAD");
		expect(run.stdout).toContain("git switch -c <change>");
	});

	it("should warn first when the branch predates the sandbox", () => {
		// GIVEN a worktree without scripts/dev-sandbox.sh, as on a branch older than the sandbox
		// WHEN a session opens there
		const run = runHook({
			from: lanes.old,
			input: { cwd: lanes.old, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the first line says its bin uses real posts until it's rebased
		const first = run.stdout.split("\n")[0];
		expect(first).toContain("predates the sandbox");
		expect(first).toContain("real posts");
		expect(first).toContain("rebase");
		expect(run.stdout).not.toContain(".sandbox/");
	});

	it("should not claim the MCP tools are refused in a Codex session", () => {
		// GIVEN a worktree, and the hook run as Codex runs it
		// WHEN a session opens there
		const run = runHook({
			mode: ["session-start", "--json", "--codex"],
			from: lanes.named,
			input: { cwd: lanes.named, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the line says to check doctor's data folder instead
		expect(run.stdout).not.toContain("refused");
		expect(run.stdout).toContain("doctor");
	});

	it("should say an OpenCode session's MCP tools run this worktree's code in the sandbox", () => {
		// GIVEN a worktree, and the hook run as OpenCode's plugin runs it
		// WHEN a session opens there
		const run = runHook({
			mode: ["session-start", "--opencode"],
			from: lanes.named,
			input: undefined,
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the line says the MCP tools use the sandbox, not that they're refused
		const first = run.stdout.split("\n")[0];
		expect(first).toContain("MCP tools run this worktree's code");
		expect(first).toContain(".sandbox/");
		expect(run.stdout).not.toContain("refused");
	});

	it("should read the worktree from the input when the hook runs in the main checkout", () => {
		// GIVEN a desktop worktree session, whose hooks run in the main checkout
		// WHEN a session opens with its cwd in the worktree
		const run = runHook({
			from: main,
			input: { cwd: lanes.named, source: "startup" },
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN the worktree's line is printed
		expect(run.stdout.split("\n")[0]).toContain(".sandbox");
	});

	it("should run without reading standard input when not given --json, as Codex's setup runs it", () => {
		// GIVEN a worktree, and no JSON on standard input
		// WHEN Codex's setup runs the hook from inside the worktree
		const run = runHook({
			mode: ["session-start", "--codex"],
			from: lanes.named,
			input: undefined,
			fakes,
			env: nodeIs26(fakes),
		});

		// THEN it describes the worktree it runs in
		expect(run.stdout).toContain("OpenSpec change brand-look");
		expect(run.status).toBe(0);
	});
});

describe("worktree-hook.sh mcp-guard", () => {
	const guard = (from: string, input: Record<string, string>, env: NodeJS.ProcessEnv = {}) =>
		runHook({ mode: ["mcp-guard"], from, input, fakes, env: { CLAUDE_PROJECT_DIR: main, ...env } });

	it("should refuse a tool call from a worktree session, naming bin/shorts-studio", () => {
		// GIVEN a session working in a worktree
		// WHEN it calls a shorts-studio MCP tool
		const run = guard(main, {
			cwd: lanes.named,
			session_id: "s-1",
			tool_name: "mcp__shorts-studio__post_list",
		});

		// THEN the hook answers with a deny and a reason
		const answer = JSON.parse(run.stdout);
		expect(answer.hookSpecificOutput).toMatchObject({
			hookEventName: "PreToolUse",
			permissionDecision: "deny",
		});
		expect(answer.hookSpecificOutput.permissionDecisionReason).toContain("bin/shorts-studio");
		expect(run.status).toBe(0);
	});

	it("should refuse a worktree session that moved outside git", () => {
		// GIVEN a session that opened in a worktree, then moved to a scratch folder
		runHook({
			from: main,
			input: { cwd: lanes.named, source: "startup", session_id: "moved-1" },
			fakes,
			env: nodeIs26(fakes),
		});
		const scratch = tempFolder();

		// WHEN it calls a shorts-studio MCP tool from there
		const run = guard(main, { cwd: scratch, session_id: "moved-1" });

		// THEN the call is refused
		expect(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
	});

	it("should let a main checkout session call the tools", () => {
		// GIVEN a session working in the main checkout
		// WHEN it calls a shorts-studio MCP tool
		const run = guard(main, { cwd: main, session_id: "main-1" });

		// THEN the hook says nothing, so the call runs
		expect(run.stdout).toBe("");
		expect(run.status).toBe(0);
	});

	it("should refuse a worktree session that moved into another repository", () => {
		// GIVEN a session that opened in a worktree, then moved into another repository's checkout
		runHook({
			from: main,
			input: { cwd: lanes.named, source: "startup", session_id: "away-1" },
			fakes,
			env: nodeIs26(fakes),
		});
		const elsewhere = makeRepo({ "README.md": "other\n" });

		// WHEN it calls a shorts-studio MCP tool from there
		const run = guard(main, { cwd: elsewhere, session_id: "away-1" });

		// THEN the call is refused: the server would still run on the user's real posts
		expect(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
	});

	it("should let a worktree session that came back to the main checkout call the tools", () => {
		// GIVEN a session that opened in a worktree, then returned to the main checkout
		runHook({
			from: main,
			input: { cwd: lanes.named, source: "startup", session_id: "back-1" },
			fakes,
			env: nodeIs26(fakes),
		});

		// WHEN it calls a shorts-studio MCP tool from the main checkout
		const run = guard(main, { cwd: main, session_id: "back-1" });

		// THEN the call runs: the main checkout's code is what it works on now
		expect(run.stdout).toBe("");
	});

	it("should let the call run when the input has no cwd and the session is unknown", () => {
		// GIVEN input without a cwd, from a session never seen
		// WHEN the guard runs
		const run = guard(main, { session_id: "unknown-1" });

		// THEN it allows, so daily use never breaks
		expect(run.stdout).toBe("");
	});

	it("should ignore a session id that could name another file", () => {
		// GIVEN a session id with a path in it
		// WHEN a worktree session opens with it, then calls a tool from the main checkout
		runHook({
			from: main,
			input: { cwd: lanes.named, source: "startup", session_id: "../../x" },
			fakes,
			env: nodeIs26(fakes),
		});
		const run = guard(main, { cwd: main, session_id: "../../x" });

		// THEN nothing was recorded for it, and the main checkout's call runs
		expect(run.stdout).toBe("");
		expect(existsSync(join(main, ".git", "x"))).toBe(false);
	});
});

describe("worktree-hook.sh usage", () => {
	it("should refuse an unknown mode", () => {
		// GIVEN a mode the hook doesn't have
		// WHEN it runs
		const run = runHook({ mode: ["sideways"], from: main, fakes });

		// THEN it exits 2 with its usage
		expect(run.status).toBe(2);
		expect(run.stderr).toContain("session-start");
	});
});
