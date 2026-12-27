import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempFolder } from "./test/git.ts";

const SCRIPT = join(import.meta.dirname, "check-release-assets.sh");

const ASSETS = [
	"shorts-studio-macos-arm64",
	"shorts-studio-linux-x64",
	"shorts-studio-linux-arm64",
	"shorts-studio-linux-x64-musl",
	"shorts-studio-linux-arm64-musl",
	"shorts-studio-windows-x64.exe",
];

/** A folder as release.yml downloads it: each binary with the hash its build job wrote. */
const tested = (): string => {
	const dir = tempFolder();
	for (const name of ASSETS) {
		const bytes = `binary ${name}`;
		writeFileSync(join(dir, name), bytes);
		const hash = createHash("sha256").update(bytes).digest("hex");
		writeFileSync(join(dir, `${name}.sha256`), `${hash}  ${name}\n`);
	}
	return dir;
};

const check = (dir: string) =>
	spawnSync("sh", [SCRIPT, dir], { encoding: "utf8", env: { PATH: process.env["PATH"] } });

describe("check-release-assets.sh", () => {
	it("should pass the six binaries, each unchanged since its smoke test", () => {
		// GIVEN the six binaries with their hashes
		const dir = tested();

		// WHEN the folder is checked
		const run = check(dir);

		// THEN every one is ok
		expect(run.status).toBe(0);
		expect(run.stdout.trim().split("\n")).toEqual(ASSETS.map((name) => `ok: ${name}`));
	});

	it("should fail when a binary changed after its smoke test", () => {
		// GIVEN one binary whose bytes differ from the hash its build job wrote
		const dir = tested();
		writeFileSync(join(dir, "shorts-studio-linux-x64-musl"), "something else");

		// WHEN the folder is checked
		const run = check(dir);

		// THEN it fails, naming that binary
		expect(run.status).toBe(1);
		expect(run.stderr).toContain("changed: shorts-studio-linux-x64-musl");
	});

	it("should fail when a binary's hash file names another binary", () => {
		// GIVEN a changed binary whose hash file holds the hash of an unchanged one
		const dir = tested();
		writeFileSync(join(dir, "shorts-studio-linux-x64"), "something else");
		copyFileSync(
			join(dir, "shorts-studio-linux-arm64.sha256"),
			join(dir, "shorts-studio-linux-x64.sha256"),
		);

		// WHEN the folder is checked
		const run = check(dir);

		// THEN it fails, naming the binary nothing vouches for
		expect(run.status).toBe(1);
		expect(run.stderr).toContain("changed: shorts-studio-linux-x64 ");
	});

	it("should fail on a wrong hash even when another hash file holds the right one", () => {
		// GIVEN one binary with a wrong hash, and its real hash in another binary's file
		const dir = tested();
		const name = "shorts-studio-linux-x64";
		const real = readFileSync(join(dir, `${name}.sha256`), "utf8");
		writeFileSync(join(dir, `${name}.sha256`), `${"0".repeat(64)}  ${name}\n`);
		appendFileSync(join(dir, "shorts-studio-linux-arm64.sha256"), real);

		// WHEN the folder is checked
		const run = check(dir);

		// THEN it fails, naming that binary
		expect(run.status).toBe(1);
		expect(run.stderr).toContain(`changed: ${name} `);
	});

	it("should fail when a platform's binary is missing", () => {
		// GIVEN a folder without the Windows binary, as when its upload never happened
		const dir = tested();
		rmSync(join(dir, "shorts-studio-windows-x64.exe"));
		rmSync(join(dir, "shorts-studio-windows-x64.exe.sha256"));

		// WHEN the folder is checked
		const run = check(dir);

		// THEN it fails, naming it
		expect(run.status).toBe(1);
		expect(run.stderr).toContain("missing: shorts-studio-windows-x64.exe");
	});

	it("should fail when a binary has no hash from its smoke test", () => {
		// GIVEN a binary uploaded without the hash its build job writes after the smoke test
		const dir = tested();
		rmSync(join(dir, "shorts-studio-macos-arm64.sha256"));

		// WHEN the folder is checked
		const run = check(dir);

		// THEN it fails, naming the missing hash
		expect(run.status).toBe(1);
		expect(run.stderr).toContain("missing: shorts-studio-macos-arm64.sha256");
	});

	it("should fail on a binary that isn't a release asset", () => {
		// GIVEN an extra binary, such as an Intel macOS build
		const dir = tested();
		writeFileSync(join(dir, "shorts-studio-macos-x64"), "intel");

		// WHEN the folder is checked
		const run = check(dir);

		// THEN it fails, naming the stray file
		expect(run.status).toBe(1);
		expect(run.stderr).toContain("unexpected: shorts-studio-macos-x64");
	});
});
