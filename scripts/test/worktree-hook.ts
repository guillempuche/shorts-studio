// Runs worktree-hook.sh with stand-ins for Node, pnpm and Nix, for its tests.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanEnv, tempFolder } from "./git.ts";
import { placeProgram } from "./programs.ts";

const HOOK = join(import.meta.dirname, "..", "worktree-hook.sh");

/** The files of a checkout the hook reads: two open changes, an archived one, the lockfiles. */
export const CHECKOUT = {
	"scripts/dev-sandbox.sh": "# the sandbox\n",
	"flake.nix": "{ }\n",
	"flake.lock": "{}\n",
	"pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
	".gitignore": "/node_modules/\n/.sandbox/\n",
	"openspec/changes/brand-look/proposal.md":
		"# Brand look\n\nBuilds on: `renderer-text-layers`, carousel, old-thing.\n\n## Why\n",
	"openspec/changes/brand-look/tasks.md":
		"# Tasks\n\n- [x] 1.1 Done\n- [ X ] 1.2 Done too\n- [ ] 1.3 Not yet\n- [~] 1.4 Not yet either\n",
	"openspec/changes/renderer-text-layers/proposal.md":
		"# Text layers\n\nBuilds on: nothing\n\n## Why\n",
	"openspec/changes/renderer-text-layers/tasks.md": "# Tasks\n\n- [ ] 1.1 A\n",
	"openspec/changes/archive/2026-11-20-old-thing/proposal.md": "# Old\n",
};

/**
 * Programs that stand in for the real ones. `system` is the user's own PATH: Node 24 and a pnpm.
 * `tools` is what the fake Nix's dev shell offers: Node 26, pnpm, ffmpeg and openspec, next to a
 * folder of GNU-like tools that must never reach the agent's PATH. Each call is logged to the
 * file FAKE_CALLS_LOG names, which every test sets to its own.
 */
const makeFakePrograms = () => {
	const root = tempFolder();
	const system = join(root, "system");
	const tools = join(root, "store", "tools", "bin");
	const gnu = join(root, "store", "gnu", "bin");
	// Answers --version as the given Node, and runs anything else on the real one: without jq,
	// the hook reads its JSON input with `node -e`.
	const node = (version: string) =>
		`#!/bin/sh\nif [ "\${1:-}" = --version ]; then echo ${version}; else exec "${process.execPath}" "$@"; fi\n`;
	// Installs by writing pnpm's marker, and logs which Node it ran with.
	const pnpm = `#!/bin/sh
echo "pnpm $* node=$(node --version) in=$PWD" >> "$FAKE_CALLS_LOG"
[ -n "\${FAKE_PNPM_SLEEP:-}" ] && sleep "$FAKE_PNPM_SLEEP"
[ "\${FAKE_PNPM_FAIL:-}" = 1 ] && { echo "no network" >&2; exit 1; }
mkdir -p node_modules && echo ok > node_modules/.modules.yaml
`;
	const nix = `#!/bin/sh
echo "nix $*" >> "$FAKE_CALLS_LOG"
store=$(cd "\${0%/*}/../store" && pwd -P)
printf '{"variables":{"PATH":{"type":"exported","value":"%s"}}}' "$store/gnu/bin:$store/tools/bin:/usr/bin"
`;
	const fakes = {
		"system/node": node("v24.4.0"),
		"system/pnpm": pnpm,
		"store/tools/bin/node": node("v26.13.0"),
		"store/tools/bin/pnpm": pnpm,
		"store/tools/bin/ffmpeg": "#!/bin/sh\n",
		"store/tools/bin/openspec": "#!/bin/sh\n",
		"store/gnu/bin/sed": "#!/bin/sh\n",
		"store/gnu/bin/xcrun": "#!/bin/sh\n",
		"nix/nix": nix,
	};
	for (const [path, text] of Object.entries(fakes)) placeProgram(join(root, path), text);
	const nixDir = join(root, "nix");
	return { system, tools, gnu, nixDir };
};

const programs = makeFakePrograms();

/** The fake programs, with a folder and a call log of this test's own. */
export const makeFakes = () => {
	const root = tempFolder();
	const log = join(root, "calls.log");
	const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
	return { ...programs, root, log, calls };
};

export type Fakes = ReturnType<typeof makeFakes>;

/** git and jq, without the real Node, so the fakes decide which Node the hook sees. */
const BASE_PATH = [
	dirname(execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim()),
	"/usr/bin",
	"/bin",
].join(":");

export interface HookRun {
	readonly mode?: ReadonlyArray<string>;
	readonly input?: Record<string, string> | undefined;
	readonly from: string;
	readonly fakes: Fakes;
	readonly nix?: boolean;
	readonly env?: NodeJS.ProcessEnv;
}

const hookEnv = ({ fakes, nix = true, env = {} }: HookRun): NodeJS.ProcessEnv =>
	cleanEnv({
		PATH: [fakes.system, ...(nix ? [fakes.nixDir] : []), BASE_PATH].join(":"),
		// Where the hook would find Nix when it isn't on PATH: nowhere, in these tests.
		WORKTREE_HOOK_NIX: join(fakes.root, "no-nix-here"),
		// Blank, so mcp-guard looks where the hook runs, never at a project the caller's shell names.
		CLAUDE_PROJECT_DIR: "",
		FAKE_CALLS_LOG: fakes.log,
		...env,
	});

const hookArgs = ({ mode = ["session-start", "--json"] }: HookRun) => [HOOK, ...mode];

export const runHook = (run: HookRun) => {
	const result = spawnSync("sh", hookArgs(run), {
		cwd: run.from,
		env: hookEnv(run),
		input: run.input === undefined ? "" : JSON.stringify(run.input),
		encoding: "utf8",
	});
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

export const runHookInBackground = (run: HookRun) =>
	new Promise<string>((resolve) => {
		const child = spawn("sh", hookArgs(run), { cwd: run.from, env: hookEnv(run) });
		let stdout = "";
		child.stdout.on("data", (chunk) => {
			stdout += chunk;
		});
		child.on("close", () => resolve(stdout));
		child.stdin.end(JSON.stringify(run.input ?? {}));
	});

/** Node 26 first on PATH, so the hook asks Nix for nothing. */
export const nodeIs26 = (f: Fakes) => ({
	PATH: [f.tools, f.system, f.nixDir, BASE_PATH].join(":"),
});
