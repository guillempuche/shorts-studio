import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { cleanEnv, tempFolder, writeFiles } from "./test/git.ts";

const ROOT = join(import.meta.dirname, "..");
const SCRIPT = join(ROOT, ".agents/skills/verify/scripts/fake-services.sh");

/** Runs the script, or `copy`, a copy of it: through `sh`, so macOS has no new program to check. */
const run = (env: NodeJS.ProcessEnv, args: ReadonlyArray<string> = [], copy?: string) =>
	spawnSync(copy === undefined ? SCRIPT : "sh", copy === undefined ? args : [copy, ...args], {
		env: cleanEnv({ PATH: `${dirname(process.execPath)}:${process.env["PATH"]}`, ...env }),
		encoding: "utf8",
	});

/** Stands in for a fake: listens, then writes its address and the token it answers. */
const STUB_FAKE = `
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
const token = "0".repeat(32);
const server = createServer((_, response) => response.end(token));
server.listen(0, "127.0.0.1", () => {
	const file = process.argv[process.argv.indexOf("--url-file") + 1];
	writeFileSync(file, "http://127.0.0.1:" + server.address().port + "\\n" + token + "\\n");
});
`;

/** Whether process `pid` is still running. */
const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** Each run starts four Node processes: about 0.5 s here, several times that on a busy CI runner. */
const START_TIMEOUT_MS = 20_000;

describe("fake-services.sh", { timeout: START_TIMEOUT_MS }, () => {
	it("should start every fake in the run's folder, and stop them and their files", async () => {
		// GIVEN a verify run's scratch folder
		const sandbox = join(tempFolder(), "verify run");
		onTestFinished(() => {
			run({ SHORTS_SANDBOX_DIR: sandbox }, ["stop"]);
		});

		// WHEN the fakes are started
		const started = run({ SHORTS_SANDBOX_DIR: sandbox });

		// THEN each has its address file, and answers its token there
		expect(started.status, started.stderr).toBe(0);
		for (const id of ["fal", "together", "elevenlabs", "fish-audio"]) {
			const [url = "", token = ""] = readFileSync(
				join(sandbox, "fakes", `${id}.url`),
				"utf8",
			).split("\n");
			expect(await (await fetch(`${url}/.well-known/shorts-fake`)).text()).toBe(token);
		}
		const pids = readFileSync(join(sandbox, "fakes.pid"), "utf8").trim().split("\n").map(Number);
		expect(pids).toHaveLength(4);

		// WHEN they're stopped
		const stopped = run({ SHORTS_SANDBOX_DIR: sandbox }, ["stop"]);
		await new Promise((wait) => setTimeout(wait, 300));

		// THEN neither runs, and their files are gone
		expect(stopped.status).toBe(0);
		expect(pids.filter(alive)).toEqual([]);
		expect(existsSync(join(sandbox, "fakes"))).toBe(false);
	});

	it("should keep a fake that is already running instead of starting another", async () => {
		// GIVEN fakes started for a run
		const sandbox = join(tempFolder(), "verify run");
		onTestFinished(() => {
			run({ SHORTS_SANDBOX_DIR: sandbox }, ["stop"]);
		});
		run({ SHORTS_SANDBOX_DIR: sandbox });
		const before = readFileSync(join(sandbox, "fakes", "together.url"), "utf8");

		// WHEN the script runs again, as the skill says to after a fake has exited
		const again = run({ SHORTS_SANDBOX_DIR: sandbox });

		// THEN the running fakes are kept, with the same address and token, and none is added
		expect(again.stdout).toContain("(already running)");
		expect(readFileSync(join(sandbox, "fakes", "together.url"), "utf8")).toBe(before);
		expect(readFileSync(join(sandbox, "fakes.pid"), "utf8").trim().split("\n")).toHaveLength(4);
	});

	it("should start each fake from whichever package holds it, and say which has none", async () => {
		// GIVEN a checkout whose FAL fake is in one package and Together's in another, with no others
		const checkout = join(tempFolder(), "checkout");
		const script = ".agents/skills/verify/scripts/fake-services.sh";
		writeFiles(checkout, {
			[script]: readFileSync(SCRIPT, "utf8"),
			"packages/providers/src/test/fal-server.ts": STUB_FAKE,
			"packages/audio/src/test/together-server.ts": STUB_FAKE,
		});
		const sandbox = join(tempFolder(), "verify run");
		onTestFinished(() => {
			run({ SHORTS_SANDBOX_DIR: sandbox }, ["stop"], join(checkout, script));
		});

		// WHEN its fakes are started
		const started = run({ SHORTS_SANDBOX_DIR: sandbox }, [], join(checkout, script));

		// THEN both run
		for (const id of ["fal", "together"]) {
			const [url = "", token] = readFileSync(join(sandbox, "fakes", `${id}.url`), "utf8").split(
				"\n",
			);
			expect(await (await fetch(url)).text()).toBe(token);
		}
		// AND it fails, naming each provider with no fake, which gets no address
		expect(started.status).toBe(1);
		for (const id of ["elevenlabs", "fish-audio"]) {
			expect(started.stderr).toContain(`there's no ${id} fake`);
			expect(existsSync(join(sandbox, "fakes", `${id}.url`))).toBe(false);
		}
	});

	it("should refuse without a scratch folder, or with a checkout's own sandbox", () => {
		// GIVEN no folder, a relative one, and a checkout's .sandbox
		const checkout = tempFolder();
		writeFileSync(join(checkout, ".git"), "gitdir: elsewhere\n");

		// WHEN the script runs with each
		const runs = [
			run({}),
			run({ SHORTS_SANDBOX_DIR: "relative" }),
			run({ SHORTS_SANDBOX_DIR: join(checkout, ".sandbox") }),
		];

		// THEN each stops with exit 2 and starts nothing
		for (const result of runs) expect(result.status, result.stderr).toBe(2);
		expect(existsSync(join(checkout, ".sandbox", "fakes"))).toBe(false);
	});

	it("should leave no address file when a fake can't start", () => {
		// GIVEN a node that exits at once
		const bin = tempFolder();
		const node = join(bin, "node");
		writeFileSync(node, "#!/bin/sh\nexit 1\n");
		chmodSync(node, 0o755);
		const sandbox = join(tempFolder(), "verify run");
		mkdirSync(sandbox);

		// WHEN the fakes are started with it
		const result = run({ SHORTS_SANDBOX_DIR: sandbox, PATH: `${bin}:${process.env["PATH"]}` });

		// THEN it fails, naming each fake, and no provider gets an address
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("the fal fake didn't start");
		expect(result.stderr).toContain("the together fake didn't start");
		expect(existsSync(join(sandbox, "fakes", "fal.url"))).toBe(false);
		expect(existsSync(join(sandbox, "fakes", "together.url"))).toBe(false);
	});
});
