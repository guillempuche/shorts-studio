import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempFolder } from "./test/git.ts";

/** Runs parallel.ts on scripts written into a folder of their own, each as `node <name>.mjs`. */
const runTogether = (scripts: Readonly<Record<string, string>>) => {
	const cwd = tempFolder();
	for (const [name, code] of Object.entries(scripts)) writeFileSync(join(cwd, `${name}.mjs`), code);
	const run = spawnSync(
		process.execPath,
		[join(import.meta.dirname, "parallel.ts"), ...Object.keys(scripts).map((n) => `node ${n}.mjs`)],
		{ cwd, encoding: "utf8" },
	);
	return { ...run, cwd };
};

/** Writes its own file, then ends once the other's is there; gives up with 1 after 10 s. */
const waitingFor = (own: string, other: string) => `
	import { existsSync, writeFileSync } from "node:fs";
	writeFileSync("${own}", "");
	const giveUp = Date.now() + 10_000;
	while (!existsSync("${other}")) {
		if (Date.now() > giveUp) process.exit(1);
		await new Promise((done) => setTimeout(done, 10));
	}
`;

describe("parallel.ts", () => {
	it("should run the commands at the same time", () => {
		// GIVEN two commands that each end only once the other has started
		// WHEN they run together
		const run = runTogether({ a: waitingFor("a", "b"), b: waitingFor("b", "a") });

		// THEN both end well
		expect(run.status, run.stdout).toBe(0);
	});

	it("should run every command to its end and name the one that failed", () => {
		// GIVEN a command that fails at once and one that passes later
		const run = runTogether({
			bad: 'console.error("a problem"); process.exit(3);',
			good: 'setTimeout(() => console.log("all good"), 200);',
		});

		// THEN both outputs are shown, and the failure is named at the end
		expect(run.status).toBe(1);
		expect(run.stdout).toContain("✗ node bad.mjs\na problem");
		expect(run.stdout).toContain("✓ node good.mjs\nall good");
		expect(run.stderr).toContain("Failed: node bad.mjs");
	});

	it("should say how it's used when given no command", () => {
		// GIVEN no commands
		// WHEN it runs
		const run = runTogether({});

		// THEN it's a usage error
		expect(run.status).toBe(2);
		expect(run.stderr).toContain("Usage:");
	});
});
