import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { describe, expect, it, onTestFinished } from "vitest";
import { IDENTITY_PATH, parseStandaloneArgs } from "./standalone.ts";

const SERVER = join(import.meta.dirname, "together-server.ts");

/** Starts the Together fake on its own, as fake-services.sh does, and waits for its file. */
const startFake = async (extra: ReadonlyArray<string> = []) => {
	const urlFile = join(tempDir(), "fakes", "together.url");
	const child: ChildProcess = spawn(
		process.execPath,
		["--disable-warning=ExperimentalWarning", SERVER, "--url-file", urlFile, ...extra],
		{ stdio: "ignore" },
	);
	onTestFinished(() => {
		child.kill("SIGKILL");
	});
	const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
	for (let i = 0; i < 100 && !existsSync(urlFile); i++) {
		await new Promise((wait) => setTimeout(wait, 50));
	}
	const [url = "", token = ""] = readFileSync(urlFile, "utf8").split("\n");
	return { child, urlFile, url, token, exited };
};

// The verify skill's fakes, which fake-services.sh starts on macOS and Linux only.
describe.skipIf(process.platform === "win32")("a fake run on its own", () => {
	it("should write its address and a token once it listens, and answer that token", async () => {
		// GIVEN the Together fake started on its own with an address file
		const fake = await startFake();

		// WHEN the file is read and the identity path asked for
		const answer = await (await fetch(`${fake.url}${IDENTITY_PATH}`)).text();

		// THEN the file holds a local address and a 32-character token, which the fake answers
		expect(fake.url).toMatch(/^http:\/\/127\.0\.0\.1:\d{1,5}$/);
		expect(fake.token).toMatch(/^[0-9a-f]{32}$/);
		expect(answer).toBe(fake.token);
		expect(readFileSync(fake.urlFile, "utf8").split("\n")).toHaveLength(3);
	});

	it("should remove its file when it's stopped", async () => {
		// GIVEN a running fake
		const fake = await startFake();

		// WHEN it's stopped as step 6 stops it
		fake.child.kill("SIGTERM");
		await fake.exited;

		// THEN its address file is gone, so no later listener on that port can be named
		expect(existsSync(fake.urlFile)).toBe(false);
	});

	it("should leave the file alone once a later fake owns it", async () => {
		// GIVEN a running fake whose file a later fake has since rewritten with its own token
		const fake = await startFake();
		writeFileSync(fake.urlFile, `http://127.0.0.1:1\n${"f".repeat(32)}\n`);

		// WHEN the first fake is stopped
		fake.child.kill("SIGTERM");
		await fake.exited;

		// THEN the later fake's file is still there
		expect(readFileSync(fake.urlFile, "utf8")).toContain("f".repeat(32));
	});

	it("should exit and remove its file after its idle time with no request", async () => {
		// GIVEN a fake told to stop after 0.01 minutes (0.6 s) without a request
		const fake = await startFake(["--idle-minutes", "0.01"]);

		// WHEN nothing calls it
		const code = await fake.exited;

		// THEN it has exited by itself, and its file is gone
		expect(code).toBe(0);
		expect(existsSync(fake.urlFile)).toBe(false);
	});
});

describe("parseStandaloneArgs", () => {
	it("should idle for 120 minutes unless told otherwise, and refuse a time that isn't positive", () => {
		// GIVEN no idle flag, one of 30, and one of 0
		// THEN the default is 120, 30 is taken, and 0 is refused
		expect(parseStandaloneArgs([])).toEqual({ urlFile: undefined, idleMinutes: 120 });
		expect(parseStandaloneArgs(["--idle-minutes", "30"]).idleMinutes).toBe(30);
		expect(() => parseStandaloneArgs(["--idle-minutes", "0"])).toThrow("above 0");
	});
});
