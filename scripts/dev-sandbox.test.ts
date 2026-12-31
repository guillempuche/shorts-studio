import { execFile, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	accessSync,
	chmodSync,
	constants,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished } from "vitest";
import { startFakeTogether } from "../packages/providers/src/test/together-server.ts";
import { addWorktree, cleanEnv, git, makeRepo, tempFolder, writeFiles } from "./test/git.ts";
import { payFirstRun, placeProgram } from "./test/programs.ts";

const ROOT = join(import.meta.dirname, "..");

/** Stands in for the CLI: prints the environment the sandbox decides, as one JSON line. */
const STUB_CLI = `
const env = process.env;
console.log(JSON.stringify({
	data: env.SHORTS_DATA_DIR ?? null,
	posts: env.SHORTS_POSTS_DIR ?? null,
	cache: env.SHORTS_CACHE_DIR ?? null,
	notes: env.SHORTS_NOTES_DIR ?? null,
	outbox: env.SHORTS_OUTBOX_DIR ?? null,
	downloads: env.SHORTS_DOWNLOADS_DIR ?? null,
	noUpdateCheck: env.SHORTS_NO_UPDATE_CHECK ?? null,
	noOwnerPrompt: env.SHORTS_NO_OWNER_PROMPT ?? null,
	user: env.USER ?? null,
	urls: Object.fromEntries(Object.entries(env).filter(([name]) => /^SHORTS_.*_URL$/.test(name))),
	keys: { alpha: env.ALPHA_KEY ?? null, beta: env.BETA_API_KEY ?? null, tests: env.TEST_ONLY_KEY ?? null },
	args: process.argv.slice(2),
}));
`;

/** A checkout with the real `bin/shorts-studio` and sandbox, two providers and the stub CLI. */
const checkoutFiles = (): Record<string, string> => ({
	"bin/shorts-studio": readFileSync(join(ROOT, "bin/shorts-studio"), "utf8"),
	"scripts/dev-sandbox.sh": readFileSync(join(ROOT, "scripts/dev-sandbox.sh"), "utf8"),
	".agents/skills/verify/scripts/sandbox.sh": readFileSync(
		join(ROOT, ".agents/skills/verify/scripts/sandbox.sh"),
		"utf8",
	),
	"apps/cli/src/main.ts": STUB_CLI,
	".gitignore": "/.sandbox/\n",
	"packages/providers/src/alpha.ts": [
		'export const ALPHA_KEY: KeySpec = { env: "ALPHA_KEY", keychain: "alpha-key" };',
		'const ALPHA: PaidService = { id: "alpha", name: "Alpha", key: ALPHA_KEY };',
	].join("\n"),
	"packages/providers/src/beta-two.ts": [
		'export const BETA_KEY: KeySpec = { env: "BETA_API_KEY", keychain: "beta-api-key" };',
		'const BETA: PaidService = { id: "beta-two", name: "Beta Two", key: BETA_KEY };',
	].join("\n"),
	// A test's fake provider: not one the CLI can call, so the sandbox leaves it alone.
	"packages/providers/src/alpha.test.ts": [
		'const KEY: KeySpec = { env: "TEST_ONLY_KEY", keychain: "test-only" };',
		'const ONLY: PaidService = { id: "only-in-tests", name: "Only", key: KEY };',
	].join("\n"),
});

/** The user's environment: their own name, Node on PATH, nothing set for shorts-studio. */
const userEnv = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv =>
	cleanEnv({
		USER: "someone",
		PATH: `${dirname(process.execPath)}:${process.env["PATH"]}`,
		// Not an agent's shell, whatever shell runs these tests.
		CLAUDECODE: "",
		...extra,
	});

/**
 * A main checkout, a linked worktree of it where Claude Code puts its worktrees, and the same files
 * outside git. They're made once for the whole file, so macOS checks each bin only once
 * (`payFirstRun`).
 */
const makeCheckouts = () => {
	const main = makeRepo(checkoutFiles());
	const worktree = addWorktree(main, join(main, ".claude", "worktrees", "lane"), "lane");
	const loose = join(tempFolder(), "loose");
	mkdirSync(loose);
	writeFiles(loose, checkoutFiles());
	// A value the sandbox refuses stops bin before it makes a folder or starts the CLI.
	for (const checkout of [main, worktree, loose]) {
		payFirstRun(join(checkout, "bin/shorts-studio"), [], {
			env: userEnv({ SHORTS_SANDBOX: "refused" }),
		});
	}
	return { main, worktree, loose };
};

const shared = makeCheckouts();

/** The checkouts as they were made: a run leaves only `.sandbox`, which this removes. */
const checkouts = () => {
	for (const checkout of Object.values(shared)) {
		rmSync(join(checkout, ".sandbox"), { recursive: true, force: true });
	}
	return shared;
};

/**
 * Runs bin as the user would from their own terminal: `script` gives it a pseudo-terminal.
 * Its output gains a carriage return per line, and on macOS a few control characters first.
 */
const runBinInTerminal = (bin: string, env: NodeJS.ProcessEnv) => {
	const args = ["post", "list", "--json"];
	const result =
		process.platform === "darwin"
			? spawnSync("script", ["-q", "/dev/null", bin, ...args], {
					env: userEnv(env),
					encoding: "utf8",
					stdio: ["ignore", "pipe", "pipe"],
				})
			: spawnSync("script", ["-qec", `'${bin}' ${args.join(" ")}`, "/dev/null"], {
					env: userEnv(env),
					encoding: "utf8",
					stdio: ["ignore", "pipe", "pipe"],
				});
	const json = result.stdout.split(/\r?\n/).find((line) => line.includes("{")) ?? "";
	return { status: result.status, seen: () => JSON.parse(json.slice(json.indexOf("{"))) };
};

const runBin = (bin: string, env: NodeJS.ProcessEnv = {}) => {
	const result = spawnSync(bin, ["post", "list", "--json"], {
		env: userEnv(env),
		encoding: "utf8",
	});
	return {
		status: result.status,
		stdout: result.stdout,
		stderr: result.stderr,
		seen: () => JSON.parse(result.stdout),
	};
};

/** `runBin` without waiting for it, for a test whose runs don't depend on each other. */
const startBin = (bin: string, env: NodeJS.ProcessEnv = {}) =>
	new Promise<{ status: unknown; stdout: string; stderr: string }>((resolve) => {
		execFile(
			bin,
			["post", "list", "--json"],
			{ env: userEnv(env), encoding: "utf8" },
			(error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }),
		);
	});

describe("bin/shorts-studio in a worktree", () => {
	it("should keep a worktree's posts and data in its .sandbox folder", () => {
		// GIVEN a linked worktree and nothing set for shorts-studio
		const { worktree } = checkouts();

		// WHEN its bin runs
		const run = runBin(join(worktree, "bin/shorts-studio"));

		// THEN the CLI gets folders inside the worktree's .sandbox, which exist: the cache too, so
		// branch code never holds or takes over the machine's render and request slots
		expect(run.seen()).toMatchObject({
			data: join(worktree, ".sandbox", "data"),
			posts: join(worktree, ".sandbox", "posts"),
			cache: join(worktree, ".sandbox", "cache"),
			notes: join(worktree, ".sandbox", "notes"),
			outbox: join(worktree, ".sandbox", "outbox"),
			downloads: join(worktree, ".sandbox", "downloads"),
		});
		expect(readdirSync(join(worktree, ".sandbox")).sort()).toEqual([
			"cache",
			"data",
			"downloads",
			"notes",
			"outbox",
			"posts",
		]);
		// AND the CLI's own arguments pass through unchanged
		expect(run.seen().args).toEqual(["post", "list", "--json"]);
		// AND branch code never asks GitHub for releases
		expect(run.seen().noUpdateCheck).toBe("1");
		// AND it never makes the Mac ask for a real approval
		expect(run.seen().noOwnerPrompt).toBe("1");
	});

	it("should replace the folders the user's environment sets", () => {
		// GIVEN the user's shell exports their real folders
		const { worktree } = checkouts();

		// WHEN a worktree's bin runs
		const run = runBin(join(worktree, "bin/shorts-studio"), {
			SHORTS_DATA_DIR: "/real/data",
			SHORTS_POSTS_DIR: "/real/posts",
			SHORTS_NOTES_DIR: "/real/notes",
			SHORTS_OUTBOX_DIR: "/real/outbox",
			SHORTS_DOWNLOADS_DIR: "/real/downloads",
		});

		// THEN the sandbox's folders win, the notes, outbox and downloads folders too, so branch
		// code never writes into the user's notes app or synced folder, nor reads their downloads
		expect(run.seen()).toMatchObject({
			data: join(worktree, ".sandbox", "data"),
			posts: join(worktree, ".sandbox", "posts"),
			notes: join(worktree, ".sandbox", "notes"),
			outbox: join(worktree, ".sandbox", "outbox"),
			downloads: join(worktree, ".sandbox", "downloads"),
		});
	});

	it("should use the folder SHORTS_SANDBOX_DIR names, as the verify skill sets it", () => {
		// GIVEN a scratch folder chosen by the verify skill
		const { worktree } = checkouts();
		const scratch = join(tempFolder(), "verify run");

		// WHEN a worktree's bin runs with it
		const run = runBin(join(worktree, "bin/shorts-studio"), { SHORTS_SANDBOX_DIR: scratch });

		// THEN posts and data live there
		expect(run.seen()).toMatchObject({
			data: join(scratch, "data"),
			posts: join(scratch, "posts"),
		});
	});

	it("should refuse a SHORTS_SANDBOX_DIR on the data folder older releases used", () => {
		// GIVEN a worktree, and the application-data folder where releases before ~/shorts-studio kept the data
		const { worktree } = checkouts();
		const home = tempFolder();
		const old =
			process.platform === "darwin"
				? join(home, "Library", "Application Support", "shorts-studio")
				: join(home, ".local", "share", "shorts-studio");
		const bin = join(worktree, "bin/shorts-studio");

		// WHEN an agent points the sandbox at it
		const run = runBin(bin, { HOME: home, XDG_DATA_HOME: "", SHORTS_SANDBOX_DIR: old });

		// THEN it stops before the CLI starts, naming that folder
		expect(run.status).toBe(2);
		expect(run.stderr).toContain(old);
	});

	it("should refuse a SHORTS_SANDBOX_DIR that holds or sits inside the user's real data", async () => {
		// GIVEN a worktree, and the user's real data folder where the CLI would look by default
		const { worktree } = checkouts();
		const home = tempFolder();
		const real = join(home, "shorts-studio");
		const bin = join(worktree, "bin/shorts-studio");
		const env = { HOME: home };

		// WHEN an agent points the sandbox at that folder, at a folder holding it, or inside it
		const overlapping = [real, home, join(real, "sub")].map((dir) =>
			startBin(bin, { ...env, SHORTS_SANDBOX_DIR: dir }),
		);
		// AND at a data folder the user's environment names
		const named = startBin(bin, { SHORTS_DATA_DIR: "/real/data", SHORTS_SANDBOX_DIR: "/real" });
		// AND, at the same time, at a scratch folder elsewhere
		const elsewhere = startBin(bin, { ...env, SHORTS_SANDBOX_DIR: join(tempFolder(), "s") });

		// THEN each stops before the CLI starts, naming the real data
		for (const run of await Promise.all([...overlapping, named])) {
			expect(run.status).toBe(2);
			expect(run.stdout).toBe("");
			expect(run.stderr).toContain("real data");
		}
		// AND the scratch folder is still fine
		expect((await elsewhere).status).toBe(0);
	});

	it("should refuse a SHORTS_SANDBOX_DIR that isn't an absolute path", () => {
		// GIVEN a relative sandbox folder
		const { worktree } = checkouts();

		// WHEN a worktree's bin runs with it
		const run = runBin(join(worktree, "bin/shorts-studio"), { SHORTS_SANDBOX_DIR: "tmp/x" });

		// THEN it stops before the CLI starts, saying why
		expect(run.status).toBe(2);
		expect(run.stdout).toBe("");
		expect(run.stderr).toContain("SHORTS_SANDBOX_DIR");
		expect(run.stderr).toContain("absolute");
	});

	it("should send every paid provider to the dead port with a fake key, and hide the Keychain", () => {
		// GIVEN two providers in the code, and a test-only one
		const { worktree } = checkouts();

		// WHEN a worktree's bin runs
		const seen = runBin(join(worktree, "bin/shorts-studio")).seen();

		// THEN both providers point at a port that refuses connections
		expect(seen.urls).toEqual({
			SHORTS_ALPHA_URL: "http://127.0.0.1:9",
			SHORTS_BETA_TWO_URL: "http://127.0.0.1:9",
		});
		// AND their keys are fake but not empty, so nothing falls back to the Keychain
		expect(seen.keys.alpha).toMatch(/^fake/);
		expect(seen.keys.beta).toMatch(/^fake/);
		// AND the test-only provider is left alone
		expect(seen.keys.tests).toBeNull();
		// AND Keychain lookups ask for an account that doesn't exist
		expect(seen.user).toBe("shorts-sandbox");
	});

	it("should print nothing on standard output besides the command's own", () => {
		// GIVEN a linked worktree
		const { worktree } = checkouts();

		// WHEN its bin runs a command with JSON output
		const run = runBin(join(worktree, "bin/shorts-studio"));

		// THEN standard output is exactly the command's one JSON line
		expect(run.stdout.trimEnd().split("\n")).toHaveLength(1);
		expect(() => JSON.parse(run.stdout)).not.toThrow();
		expect(run.stderr).toBe("");
	});

	it("should still use the sandbox when git's hook variables point at the main checkout", () => {
		// GIVEN GIT_DIR and GIT_WORK_TREE as git exports them to a hook in the main checkout
		const { main, worktree } = checkouts();

		// WHEN a worktree's bin runs from such a hook
		const run = runBin(join(worktree, "bin/shorts-studio"), {
			GIT_DIR: join(main, ".git"),
			GIT_WORK_TREE: main,
		});

		// THEN it still knows it's a worktree
		expect(run.seen().data).toBe(join(worktree, ".sandbox", "data"));
	});

	it("should decide from where bin really is, when it's reached through a symbolic link", () => {
		// GIVEN a link to a worktree's bin from a folder outside any checkout
		const { worktree } = checkouts();
		const link = join(tempFolder(), "shorts-studio");
		symlinkSync(join(worktree, "bin/shorts-studio"), link);

		// WHEN the link runs
		const run = runBin(link);

		// THEN it uses that worktree's sandbox
		expect(run.seen().data).toBe(join(worktree, ".sandbox", "data"));
	});
});

/** Eight runs of bin, each starting a shell: about 2 s here, several times that on a CI runner. */
const BIN_RUNS_TIMEOUT_MS = 30_000;

describe("local fakes in the sandbox", () => {
	/**
	 * Serves the real Together fake from this process, as `alpha`'s in `sandbox`, with the file the
	 * verify skill's would write. It listens before this returns, so no test waits for a fake to
	 * start; bin must then run without blocking this process, or the fake can't answer it.
	 */
	const startFake = async (sandbox: string) => {
		const token = randomBytes(16).toString("hex");
		const fake = await startFakeTogether({ standalone: { token, touched: () => {} } });
		onTestFinished(fake.close);
		const file = join(sandbox, "fakes", "alpha.url");
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, `${fake.url}\n${token}\n`);
		return { file, url: fake.url, token };
	};

	/** What the CLI saw when bin ran, with this process free to serve the fake meanwhile. */
	const seenByBin = async (bin: string, env: NodeJS.ProcessEnv = {}) => {
		const { stdout } = await promisify(execFile)(bin, ["post", "list", "--json"], {
			env: userEnv(env),
			encoding: "utf8",
		});
		return JSON.parse(stdout);
	};

	/** A PATH with links to every tool on the current one except `curl`. */
	const pathWithoutCurl = (): string => {
		const bin = tempFolder();
		const dirs = (process.env["PATH"] ?? "").split(":");
		const executable = (file: string) => {
			try {
				accessSync(file, constants.X_OK);
				return true;
			} catch {
				return false;
			}
		};
		// git's own program, not the first `git` on PATH: macOS's /usr/bin/git only looks for one, and
		// in the Nix shell it would find this link and start itself without end.
		symlinkSync(join(git(ROOT, "--exec-path"), "git"), join(bin, "git"));
		for (const tool of [
			"grep",
			"tr",
			"wc",
			"mkdir",
			"env",
			"dirname",
			"realpath",
			"uname",
			"cat",
			"sh",
			"node",
		]) {
			const found = dirs.map((dir) => join(dir, tool)).find(executable);
			if (found) symlinkSync(found, join(bin, tool));
		}
		return bin;
	};

	it("should send a provider to the fake the sandbox folder names, once it answers the token", async () => {
		// GIVEN a worktree, and the fake started for provider alpha in a verify sandbox
		const { worktree } = checkouts();
		const sandbox = join(tempFolder(), "verify run");
		const fake = await startFake(sandbox);

		// WHEN bin runs in that sandbox
		const seen = await seenByBin(join(worktree, "bin/shorts-studio"), {
			SHORTS_SANDBOX_DIR: sandbox,
		});

		// THEN alpha goes to the fake, and beta, with no fake, to the dead port
		expect(seen.urls).toEqual({
			SHORTS_ALPHA_URL: fake.url,
			SHORTS_BETA_TWO_URL: "http://127.0.0.1:9",
		});
		// AND its key stays fake
		expect(seen.keys.alpha).toMatch(/^fake/);
	});

	it(
		"should keep the dead port for an address the sandbox can't trust",
		async () => {
			// GIVEN a worktree, a running fake, and files naming addresses that aren't that fake
			const { worktree } = checkouts();
			const sandbox = join(tempFolder(), "verify run");
			const fake = await startFake(sandbox);
			const port = fake.url.split(":").at(-1);
			const untrusted = [
				`http://localhost:${port}\n${fake.token}\n`,
				`http://10.0.0.1:${port}\n${fake.token}\n`,
				`https://127.0.0.1:${port}\n${fake.token}\n`,
				`${fake.url}/v1\n${fake.token}\n`,
				`${fake.url}\n${fake.token}\nextra\n`,
				`${fake.url}\n${"0".repeat(32)}\n`,
				`${fake.url}\n`,
				"",
			];

			for (const content of untrusted) {
				// WHEN the file holds one of them and bin runs
				writeFileSync(fake.file, content);
				const seen = await seenByBin(join(worktree, "bin/shorts-studio"), {
					SHORTS_SANDBOX_DIR: sandbox,
				});

				// THEN alpha stays on the dead port
				expect(seen.urls.SHORTS_ALPHA_URL, JSON.stringify(content)).toBe("http://127.0.0.1:9");
			}
		},
		BIN_RUNS_TIMEOUT_MS,
	);

	it("should ignore an address from the environment, and a machine without curl", async () => {
		// GIVEN a worktree and a running fake whose file is correct
		const { worktree } = checkouts();
		const sandbox = join(tempFolder(), "verify run");
		const fake = await startFake(sandbox);
		const bin = join(worktree, "bin/shorts-studio");

		// WHEN another sandbox gets the fake's address only from the environment
		// AND, at the same time, the right sandbox runs where curl isn't on the PATH
		const [fromEnv, noCurl] = await Promise.all([
			seenByBin(bin, {
				SHORTS_SANDBOX_DIR: join(tempFolder(), "other"),
				SHORTS_ALPHA_URL: fake.url,
			}),
			seenByBin(bin, { SHORTS_SANDBOX_DIR: sandbox, PATH: pathWithoutCurl() }),
		]);

		// THEN both keep alpha on the dead port
		expect(fromEnv.urls.SHORTS_ALPHA_URL).toBe("http://127.0.0.1:9");
		expect(noCurl.urls.SHORTS_ALPHA_URL).toBe("http://127.0.0.1:9");
	});
});

describe("bin/shorts-studio elsewhere", () => {
	it("should leave the main checkout on the user's own folders and keys", () => {
		// GIVEN the main checkout and the user's real folders in the environment
		const { main } = checkouts();

		// WHEN its bin runs
		const seen = runBin(join(main, "bin/shorts-studio"), { SHORTS_DATA_DIR: "/real/data" }).seen();

		// THEN nothing is changed
		expect(seen).toMatchObject({ data: "/real/data", posts: null, user: "someone", urls: {} });
		expect(seen.keys.alpha).toBeNull();
	});

	it("should leave a copy outside git on the user's own folders", () => {
		// GIVEN the same files in a folder that isn't a git checkout
		const { loose } = checkouts();

		// WHEN its bin runs
		const seen = runBin(join(loose, "bin/shorts-studio")).seen();

		// THEN nothing is changed
		expect(seen).toMatchObject({ data: null, user: "someone", urls: {} });
	});

	it("should turn the sandbox off in a worktree with SHORTS_SANDBOX=0 from the user's own terminal", () => {
		// GIVEN a worktree, with the sandbox switched off in the user's terminal
		const { worktree } = checkouts();

		// WHEN its bin runs there
		const run = runBinInTerminal(join(worktree, "bin/shorts-studio"), {
			SHORTS_SANDBOX: "0",
			SHORTS_DATA_DIR: "/real/data",
		});

		// THEN the user's own folder is used
		expect(run.status).toBe(0);
		expect(run.seen()).toMatchObject({ data: "/real/data", user: "someone", urls: {} });
	});

	it("should refuse SHORTS_SANDBOX=0 in a worktree from an agent's shell", () => {
		// GIVEN a worktree, and an agent that switches the sandbox off to reach a real post
		const { worktree } = checkouts();

		// WHEN its bin runs in the agent's shell
		const run = runBin(join(worktree, "bin/shorts-studio"), {
			SHORTS_SANDBOX: "0",
			CLAUDECODE: "1",
		});

		// THEN it stops before the CLI starts, saying only the user can do that
		expect(run.status).toBe(2);
		expect(run.stdout).toBe("");
		expect(run.stderr).toContain("only from the user's own terminal");
	});

	it("should refuse SHORTS_SANDBOX=0 in a worktree when no terminal is attached", () => {
		// GIVEN a worktree, and a caller with no terminal, as any agent's shell is
		const { worktree } = checkouts();

		// WHEN its bin runs with the sandbox switched off
		const run = runBin(join(worktree, "bin/shorts-studio"), { SHORTS_SANDBOX: "0" });

		// THEN it stops before the CLI starts
		expect(run.status).toBe(2);
		expect(run.stdout).toBe("");
	});

	it("should accept SHORTS_SANDBOX=0 in the main checkout from any shell", () => {
		// GIVEN the main checkout, where the sandbox is off anyway, and an agent's shell
		const { main } = checkouts();

		// WHEN its bin runs with the sandbox switched off
		const run = runBin(join(main, "bin/shorts-studio"), {
			SHORTS_SANDBOX: "0",
			CLAUDECODE: "1",
			SHORTS_DATA_DIR: "/real/data",
		});

		// THEN nothing changes
		expect(run.status).toBe(0);
		expect(run.seen()).toMatchObject({ data: "/real/data", user: "someone" });
	});

	it("should turn the sandbox on in the main checkout with SHORTS_SANDBOX=1", () => {
		// GIVEN the main checkout, with the sandbox switched on
		const { main } = checkouts();

		// WHEN its bin runs
		const seen = runBin(join(main, "bin/shorts-studio"), { SHORTS_SANDBOX: "1" }).seen();

		// THEN it uses the main checkout's own .sandbox
		expect(seen).toMatchObject({ data: join(main, ".sandbox", "data"), user: "shorts-sandbox" });
	});

	it("should refuse a SHORTS_SANDBOX that is neither 0 nor 1", () => {
		// GIVEN a value that could be read either way
		const { worktree } = checkouts();

		// WHEN a worktree's bin runs with it
		const run = runBin(join(worktree, "bin/shorts-studio"), { SHORTS_SANDBOX: "yes" });

		// THEN it stops before the CLI starts, naming the values it takes
		expect(run.status).toBe(2);
		expect(run.stdout).toBe("");
		expect(run.stderr).toContain("SHORTS_SANDBOX");
	});
});

describe("the verify skill's sandbox.sh", () => {
	/**
	 * Sources sandbox.sh in a shell in `dir`, as the verify skill does, then runs bin there and
	 * prints the shell's own folder variables after it.
	 */
	const runAfterSandbox = (dir: string, env: NodeJS.ProcessEnv = {}) => {
		const scratch = join(tempFolder(), "verify run");
		const result = spawnSync(
			"sh",
			[
				"-c",
				'. .agents/skills/verify/scripts/sandbox.sh >/dev/null && bin/shorts-studio post list --json && echo "shell: ${SHORTS_DATA_DIR-unset} ${SHORTS_POSTS_DIR-unset}"',
			],
			{ cwd: dir, env: userEnv({ SANDBOX: scratch, ...env }), encoding: "utf8" },
		);
		const [json = "", shell = ""] = result.stdout.trim().split("\n");
		return {
			status: result.status,
			stderr: result.stderr,
			scratch,
			seen: () => JSON.parse(json),
			shell,
		};
	};

	it("should let bin run in the shell it set up, on the sandbox's folders", () => {
		// GIVEN a worktree and the main checkout
		const { main, worktree } = checkouts();

		for (const dir of [worktree, main]) {
			// WHEN the verify skill sources sandbox.sh there and then runs bin
			const run = runAfterSandbox(dir);

			// THEN bin runs, with posts and data in the scratch folder
			expect(run.stderr, dir).toBe("");
			expect(run.status, dir).toBe(0);
			expect(run.seen(), dir).toMatchObject({
				data: join(run.scratch, "data"),
				posts: join(run.scratch, "posts"),
				user: "shorts-sandbox",
			});
		}
	});

	it("should leave the shell's own folder settings as they were", () => {
		// GIVEN a shell whose user names their real data folder, and sets no posts folder
		const { worktree } = checkouts();

		// WHEN sandbox.sh is sourced there
		const run = runAfterSandbox(worktree, { SHORTS_DATA_DIR: "/real/data" });

		// THEN bin still uses the sandbox, and the shell keeps the user's values, so each bin run
		// checks the sandbox against the real data again
		expect(run.seen().data).toBe(join(run.scratch, "data"));
		expect(run.shell).toBe("shell: /real/data unset");
	});

	it("should keep the Keychain hidden after a refusal, and work once the cause is fixed", () => {
		// GIVEN a worktree where someone is half-way through writing a provider, and a shell whose user
		// names their real data folder
		const { worktree } = checkouts();
		const unfinished = join(worktree, "packages/providers/src/unfinished.ts");
		onTestFinished(() => rmSync(unfinished, { force: true }));
		writeFileSync(unfinished, "const GAMMA: PaidService = {\n");

		// WHEN sandbox.sh is sourced there, the file is fixed, and it's sourced again before bin runs
		const run = spawnSync(
			"sh",
			[
				"-c",
				[
					"source_it() { . .agents/skills/verify/scripts/sandbox.sh >/dev/null; }",
					'source_it; echo "status $?, user $USER, data $SHORTS_DATA_DIR"',
					'rm "$1"',
					"source_it && bin/shorts-studio post list --json",
				].join("\n"),
				"sh",
				unfinished,
			],
			{
				cwd: worktree,
				env: userEnv({ SANDBOX: join(tempFolder(), "run"), SHORTS_DATA_DIR: "/real/data" }),
				encoding: "utf8",
			},
		);
		const [refused, json = ""] = run.stdout.split("\n");

		// THEN the refusal leaves the Keychain out of that shell's reach, and its own data folder as it was
		expect(run.stderr).toContain("const GAMMA: PaidService = {");
		expect(refused).toBe("status 1, user shorts-sandbox, data /real/data");
		// AND the second time the sandbox is set up and bin runs in it
		expect(run.status, run.stderr).toBe(0);
		expect(JSON.parse(json)).toMatchObject({
			user: "shorts-sandbox",
			urls: { SHORTS_ALPHA_URL: DEAD },
		});
	});
});

/**
 * Sources dev-sandbox.sh for `checkout` in a shell given the arguments `one` and `two words`, with
 * the sandbox on, then runs `after` in that shell and returns its lines. `before` runs first.
 */
const sourceSandbox = (
	checkout: string,
	{
		before = ":",
		after = "env",
		input = "",
	}: { before?: string; after?: string; input?: string } = {},
) => {
	const result = spawnSync(
		"sh",
		[
			"-c",
			// A line of its own: shells ignore `set -e` for a command before `&&` or `||`.
			`${before}; checkout=$1; shift; . "$checkout/scripts/dev-sandbox.sh"; ${after}`,
			"sh",
			checkout,
			"one",
			"two words",
		],
		{
			env: userEnv({ SHORTS_SANDBOX: "1", SHORTS_SANDBOX_DIR: join(tempFolder(), "sourced") }),
			encoding: "utf8",
			input,
		},
	);
	return { status: result.status, stderr: result.stderr, lines: result.stdout.split("\n") };
};

/** The provider addresses and fake keys in `env`'s lines, sorted. */
const blocked = (lines: ReadonlyArray<string>) =>
	lines.filter((line) => /^SHORTS_[A-Z0-9_]+_URL=|=fake-sandbox-key$/.test(line)).sort();

/** The port that refuses connections. */
const DEAD = "http://127.0.0.1:9";

/** What the sandbox blocks for the providers of `checkoutFiles`. */
const BLOCKED = [
	"ALPHA_KEY=fake-sandbox-key",
	"BETA_API_KEY=fake-sandbox-key",
	`SHORTS_ALPHA_URL=${DEAD}`,
	`SHORTS_BETA_TWO_URL=${DEAD}`,
];

/** The fixture's files in a folder outside git, for a test that changes its source files. */
const looseCheckout = () => {
	const root = join(tempFolder(), "loose");
	writeFiles(root, checkoutFiles());
	return { root, providers: join(root, "packages/providers/src") };
};

describe("how the sandbox reads the source files", () => {
	it("should block a service and its key in any package or app, in a folder inside its src too", () => {
		// GIVEN a paid service in another package's src/infra, whose real key the user's shell exports,
		// and a free one in an app
		const { root } = looseCheckout();
		writeFiles(root, {
			"packages/audio/src/infra/gamma.ts": [
				'export const GAMMA_KEY: KeySpec = { env: "GAMMA_KEY", keychain: "gamma-key" };',
				'const GAMMA: PaidService = { id: "gamma", name: "Gamma", key: GAMMA_KEY };',
			].join("\n"),
			"apps/cli/src/delta.ts": 'const DELTA: NetworkService = { id: "delta", name: "Delta" };',
		});

		// WHEN the sandbox is set up for that checkout
		const run = sourceSandbox(root, { before: "export GAMMA_KEY=from-the-shell" });

		// THEN both get the dead port and the key a fake value, besides the two providers
		expect(run.stderr).toBe("");
		expect(blocked(run.lines)).toEqual(
			[
				...BLOCKED,
				"GAMMA_KEY=fake-sandbox-key",
				`SHORTS_GAMMA_URL=${DEAD}`,
				`SHORTS_DELTA_URL=${DEAD}`,
			].sort(),
		);
	});

	it("should leave alone what's declared for tests, and generated files", () => {
		// GIVEN declarations in two packages' src/test, in a test beside its module and in a generated
		// file, besides the one in alpha.test.ts
		const { root } = looseCheckout();
		const deep = 'const DEEP: PaidService = { id: "deep", name: "Deep", key: DEEP_KEY };';
		writeFiles(root, {
			"packages/providers/src/test/helper.ts": deep,
			"packages/audio/src/test/helper.ts": deep,
			"packages/audio/src/infra/gamma.test.ts": deep,
			"packages/audio/src/page.generated.ts": deep,
		});

		// WHEN the sandbox is set up for that checkout
		const run = sourceSandbox(root);

		// THEN only the two providers are blocked
		expect(blocked(run.lines)).toEqual(BLOCKED);
	});

	it("should still block every provider beside a dangling link, a folder named like a file, or bytes", () => {
		// GIVEN, listed before the providers and between them, a link to nothing and a folder named like
		// a source file
		const { root, providers } = looseCheckout();
		for (const place of ["aaa", "alpha-z"]) {
			symlinkSync(join(root, "gone.ts"), join(providers, `${place}-link.ts`));
			mkdirSync(join(providers, `${place}-folder.ts`));
		}
		// AND a provider in a file, and on a line, that hold bytes that aren't text
		writeFileSync(
			join(providers, "bytes.ts"),
			Buffer.concat([
				Buffer.from([0, 0xff, 0xfe, 10]),
				Buffer.from('const GAMMA: PaidService = { id: "gamma", name: "'),
				Buffer.from([0xff]),
				Buffer.from('", key: ALPHA_KEY };\n'),
			]),
		);

		// WHEN the sandbox is set up for that checkout
		const run = sourceSandbox(root);

		// THEN all three are blocked
		expect(run.status).toBe(0);
		expect(blocked(run.lines)).toEqual([...BLOCKED, `SHORTS_GAMMA_URL=${DEAD}`].sort());
	});

	it("should read the files with grep itself, whatever the shell calls grep", () => {
		// GIVEN a shell that wraps grep in a function of its own, as agents' shells do, and asks for
		// coloured output
		const { root } = looseCheckout();

		// WHEN it sources the sandbox
		const run = sourceSandbox(root, {
			before: "grep() { return 1; }; export GREP_OPTIONS=--color=always",
		});

		// THEN both providers are blocked
		expect(blocked(run.lines)).toEqual(BLOCKED);
		// AND the shell keeps its own setting
		expect(run.lines).toContain("GREP_OPTIONS=--color=always");
	});

	it("should block every provider in a shell that stops at the first error", () => {
		// GIVEN a provider file that declares nothing, listed before the ones that do
		const { root } = looseCheckout();
		writeFiles(root, { "packages/providers/src/aaa.ts": "export const NOTHING = 1;" });

		// WHEN a shell with `set -e` sources the sandbox
		const run = sourceSandbox(root, { before: "set -e" });

		// THEN both providers are blocked
		expect(run.status).toBe(0);
		expect(blocked(run.lines)).toEqual(BLOCKED);
	});

	it("should leave standard input to the command", () => {
		// GIVEN a checkout with providers
		const { root } = looseCheckout();

		// WHEN the sandbox is set up there, and the command then reads its standard input
		const run = sourceSandbox(root, { after: "env; cat", input: "for the command" });

		// THEN the providers are blocked
		expect(blocked(run.lines)).toEqual(BLOCKED);
		// AND the command gets all of its input, as `mcp serve` needs
		expect(run.lines.at(-1)).toBe("for the command");
	});

	it("should leave nothing of its own in the shell that sources it", () => {
		// GIVEN a checkout, and a shell with arguments of its own
		const { root } = looseCheckout();

		// WHEN that shell sources the sandbox and lists its arguments, variables and functions
		const run = sourceSandbox(root, {
			after: `printf 'argument: %s\\n' "$@"; set; typeset -f 2>/dev/null || true`,
		});

		// THEN its arguments are the ones it had
		expect(run.lines.filter((line) => line.startsWith("argument: "))).toEqual([
			"argument: one",
			"argument: two words",
		]);
		// AND none of the script's variables or functions is left
		expect(run.lines.filter((line) => line.startsWith("shorts_sandbox"))).toEqual([]);
	});
});

describe("when the sandbox can't be sure it found every paid service", () => {
	/**
	 * Runs bin in `root` with the sandbox on, checks that it refused before the CLI started, and
	 * returns what it said. `sh` runs it, so macOS has no new program to check.
	 */
	const refusal = (root: string, env: NodeJS.ProcessEnv = {}): string => {
		const run = spawnSync("sh", [join(root, "bin/shorts-studio"), "post", "list", "--json"], {
			env: userEnv({ SHORTS_SANDBOX: "1", ...env }),
			encoding: "utf8",
		});
		expect(run.status, run.stderr).toBe(2);
		expect(run.stdout).toBe("");
		expect(run.stderr).toContain("nothing ran");
		return run.stderr;
	};

	it("should refuse when a source file can't be read, naming it", () => {
		// GIVEN a source file without read permission beside providers that can be read
		const { root } = looseCheckout();
		writeFiles(root, { "packages/audio/src/infra/locked.ts": "// locked\n" });
		chmodSync(join(root, "packages/audio/src/infra/locked.ts"), 0o000);

		// WHEN bin runs in the sandbox
		const said = refusal(root);

		// THEN it says which file, and what to do
		expect(said).toContain("packages/audio/src/infra/locked.ts");
		expect(said).toContain("Make them readable");
	});

	it.each([
		["only keys", { "packages/a/src/a.ts": 'const A: KeySpec = { env: "A", keychain: "a" };' }],
		[
			"only services",
			{ "packages/a/src/a.ts": 'const A: NetworkService = { id: "a", name: "A" };' },
		],
		["no declaration", { "packages/a/src/a.ts": "export const A = 1;" }],
		["no packages folder", {}],
	])("should refuse with %s", (_, files) => {
		// GIVEN a checkout with those files in place of its packages
		const { root } = looseCheckout();
		rmSync(join(root, "packages"), { recursive: true });
		writeFiles(root, files);

		// WHEN bin runs in the sandbox
		const said = refusal(root);

		// THEN it says that it found none, and where it looked
		expect(said).toContain("found no PaidService, or no KeySpec");
		expect(said).toContain(join(root, "packages"));
	});

	it("should refuse a checkout with no source folder at all", () => {
		// GIVEN a checkout without packages or apps
		const { root } = looseCheckout();
		rmSync(join(root, "packages"), { recursive: true });
		rmSync(join(root, "apps"), { recursive: true });

		// WHEN bin runs in the sandbox
		const said = refusal(root);

		// THEN it says there's nowhere to look
		expect(said).toContain("there's no packages/*/src or apps/*/src folder");
	});

	it.each([
		["wrapped over several lines", "const GAMMA: PaidService = {", '\n\tid: "gamma",\n};'],
		[
			"that ends on another line",
			'const GAMMA: PaidService = { id: "gamma",',
			"\n\tkey: { env } };",
		],
		["with an odd id", 'const GAMMA: PaidService = { id: "Gam ma", name: "G", key: K };', ""],
		["with an id that isn't quoted", "const GAMMA: PaidService = { id: GAMMA_ID, key: K };", ""],
		["with an odd key name", 'const K: KeySpec = { env: "gamma-key", keychain: "g" };', ""],
		[
			"whose type is imported whole",
			'const G: M.PaidService = { id: "g", name: "G", key: K };',
			"",
		],
		["whose type has another name", 'const G: QueueService = { id: "g", name: "G", key: K };', ""],
		[
			"with its key inside",
			'const G: PaidService = { id: "g", name: "G", key: { env: "G_KEY", keychain: "g" } };',
			"",
		],
	])("should refuse a declaration %s, printing it", (_, line, rest) => {
		// GIVEN such a declaration beside providers the sandbox can read
		const { root } = looseCheckout();
		writeFiles(root, { "packages/audio/src/infra/gamma.ts": `${line}${rest}\n` });

		// WHEN bin runs in the sandbox
		const said = refusal(root);

		// THEN it prints the line, and how to write it
		expect(said).toContain(line);
		expect(said).toContain("Write it on one line");
	});

	it.each([
		["fails, though it printed the names", 'command -p tr "$@"\nexit 1\n'],
		["prints nothing, though it succeeds", "exit 0\n"],
	])("should refuse when tr %s", (_, body) => {
		// GIVEN that tr first on the PATH, which the sandbox names the address variables with
		const { root } = looseCheckout();
		const bin = tempFolder();
		placeProgram(join(bin, "tr"), `#!/bin/sh\n${body}`);

		// WHEN bin runs in the sandbox
		const said = refusal(root, { PATH: `${bin}:${userEnv()["PATH"]}` });

		// THEN it says that tr is what to check
		expect(said).toContain("Check that tr is on the PATH");
	});
});

/** The names a source file gives its services (`id`) and its keys (`env`). */
interface Declared {
	readonly services: ReadonlyArray<string>;
	readonly keys: ReadonlyArray<string>;
}

/** A comment, a string on one line, a bracket, or text between them. */
const TOKENS =
	/\/\/.*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[{}[\]()]|[^"'/{}[\]()]+|[\s\S]/g;
const CLOSES: Readonly<Record<string, string>> = { "}": "{", "]": "[", ")": "(" };

/** The text of each `{…}` in `source`, without its comments and what its own brackets hold. */
const braced = (source: string): ReadonlyArray<string> => {
	const found: Array<string> = [];
	let open: Array<{ bracket: string; text: string }> = [];
	for (const [token] of source.matchAll(TOKENS)) {
		const parent = open.at(-1);
		if (token.startsWith("//") || token.startsWith("/*")) continue;
		if (["{", "[", "("].includes(token)) {
			open.push({ bracket: token, text: "" });
		} else if (CLOSES[token] !== undefined) {
			// A bracket inside a regular expression can have no partner: skip to the one that matches.
			const at = open.findLastIndex(({ bracket }) => bracket === CLOSES[token]);
			if (at === -1) continue;
			if (token === "}") found.push(open[at]?.text ?? "");
			open = open.slice(0, at);
			const outside = open.at(-1);
			if (outside) outside.text += "()";
		} else if (parent) {
			parent.text += token;
		}
	}
	return found;
};

/**
 * What a source file declares, told by the shape of its object literals and nothing the sandbox's
 * script looks at: a quoted `id` with a `key`, or with only a `name`, is a service, and a quoted
 * `env` with a `keychain` is a key, whatever their type, line breaks or other fields.
 */
const declaredIn = (source: string): Declared => {
	const services: Array<string> = [];
	const keys: Array<string> = [];
	for (const text of braced(source)) {
		const fields = [...text.matchAll(/(?:^|,)\s*["']?([\w$]+)["']?\s*(?=[:,(]|$)/g)].map(
			([, name]) => name,
		);
		const quoted = (field: string) =>
			new RegExp(`(?:^|,)\\s*["']?${field}["']?\\s*:\\s*(["'\`])(.+?)\\1`).exec(text)?.[2];
		const id = quoted("id");
		const env = quoted("env");
		const isFree = fields.length === 2 && fields.includes("name");
		if (id !== undefined && (fields.includes("key") || isFree)) services.push(id);
		if (env !== undefined && fields.includes("keychain")) keys.push(env);
	}
	return { services, keys };
};

/** Whether a source file looks up the address `SHORTS_<ID>_URL` gives a service. */
const readsAddress = (source: string): boolean => /\bendpoints\s*(?:\?\.)?\s*\[/.test(source);

describe("the finder that guards the sandbox", () => {
	it.each([
		["on one line", 'const A: PaidService = { id: "a-1", name: "A", key: K };'],
		[
			"over several lines",
			'const A: PaidService = {\n\tid: "a-1", // {\n\tname: "A",\n\tkey: K,\n};',
		],
		["with no annotation", "const A = { id: 'a-1', name: `A`, key: K } satisfies PaidService;"],
		["of another type, with more fields", 'const A: M.Q = { queue: [1], id: "a-1", key: K };'],
		["with its key inside", 'const A = { id: "a-1", key: { env: KEY_NAME, keychain: "a" } };'],
		["passed to a function", 'make({ name: "A", id: "a-1", key }, { retries: 2 });'],
		["that is free", 'const A = { id: "a-1", name: "A" };'],
		[
			"after a bracket in a regular expression",
			'const R = /[({]/;\nconst A = { id: "a-1", key: K };',
		],
	])("should find a service %s", (_, source) => {
		expect(declaredIn(source).services).toEqual(["a-1"]);
	});

	it.each([
		["a key on one line", 'const K: KeySpec = { env: "A_KEY", keychain: "a" };'],
		["a key over several lines", "const K = {\n\tkeychain: 'a',\n\tenv: 'A_KEY',\n};"],
		["a key inside its service", 'const A = { id: "a", key: { env: "A_KEY", keychain: "a" } };'],
	])("should find %s", (_, source) => {
		expect(declaredIn(source).keys).toEqual(["A_KEY"]);
	});

	it.each([
		["the types", "interface S { readonly id: string; readonly key: KeySpec }"],
		["another kind of object", 'const V = { id: "a", name: "A", locale: "en" };'],
		["a comment", '// const A: PaidService = { id: "a", name: "A", key: K };'],
	])("should not take %s for a declaration", (_, source) => {
		expect(declaredIn(source)).toEqual({ services: [], keys: [] });
	});

	it("should tell a file that reads an address, for the services it can't see", () => {
		// GIVEN a service made by a factory, and one spread from another, whose shape says nothing
		const factory = 'const A = service("a"); const base = env.endpoints[A.id] ?? BASE_URL;';
		const spread = "const A = { ...BASE, key: K }; const base = env.endpoints?.[A.id];";

		for (const source of [factory, spread]) {
			// WHEN / THEN no service is found, but the file is known to use one
			expect(declaredIn(source).services).toEqual([]);
			expect(readsAddress(source)).toBe(true);
		}
	});
});

/**
 * Every source file under packages/ and apps/, links followed. Left out: installed packages, tests,
 * and each package's own src/test, which production code can't import (biome.json).
 */
const sourceFiles = (): ReadonlyArray<string> => {
	const found: Array<string> = [];
	const seen = new Set<string>();
	const walk = (folder: string): void => {
		// A link can lead back to a folder that holds it.
		const real = realpathSync(folder);
		if (seen.has(real)) return;
		seen.add(real);
		for (const name of readdirSync(folder)) {
			const path = join(folder, name);
			const kind = statSync(path, { throwIfNoEntry: false });
			if (kind?.isDirectory()) {
				const ownTests = /^(?:packages|apps)\/[^/]+\/src\/test$/.test(relative(ROOT, path));
				if (name !== "node_modules" && !ownTests) walk(path);
			} else if (kind?.isFile() && /\.(?:tsx?|mts|js)$/.test(name) && !name.includes(".test.")) {
				found.push(path);
			}
		}
	};
	walk(join(ROOT, "packages"));
	walk(join(ROOT, "apps"));
	return found;
};

/** Reads every address, for the warning rows; it declares no service. */
const READS_EVERY_ADDRESS = "packages/manifest/src/infra/env.ts";

describe("the sandbox's view of the real providers", () => {
	it("should block every service and key declared anywhere in the repository", () => {
		// GIVEN what the repository's source files declare, found by the shape of their objects
		const files = sourceFiles().map((path) => {
			const source = readFileSync(path, "utf8");
			return { path: relative(ROOT, path), ...declaredIn(source), uses: readsAddress(source) };
		});
		const services = files.flatMap((file) => file.services);
		const keys = files.flatMap((file) => file.keys);

		// WHEN the real sandbox is set up for this repository
		const { lines } = sourceSandbox(ROOT);

		// THEN it blocks exactly those: the dead port for each service, a fake value for each key
		expect(blocked(lines)).toEqual(
			[
				...keys.map((key) => `${key}=fake-sandbox-key`),
				...services.map((id) => `SHORTS_${id.toUpperCase().replaceAll("-", "_")}_URL=${DEAD}`),
			].sort(),
		);
		expect(services.length).toBeGreaterThan(0);
		expect(keys.length).toBeGreaterThan(0);
		// AND each file that looks up a service's address holds its declaration, so none is made in a way
		// that neither the sandbox nor the shapes above can see
		const unexplained = files.filter(
			(file) => file.uses && file.services.length === 0 && file.path !== READS_EVERY_ADDRESS,
		);
		expect(unexplained.map((file) => file.path)).toEqual([]);
	});

	it("should point Google Fonts at the dead port too, though it's free", () => {
		// GIVEN the repository's real providers, Google Fonts among them with no key

		// WHEN the real sandbox is set up for this repository
		const { lines } = sourceSandbox(ROOT);

		// THEN font downloads go to the port that refuses connections, not to Google
		expect(lines).toContain(`SHORTS_GOOGLE_FONTS_URL=${DEAD}`);
	});
});
