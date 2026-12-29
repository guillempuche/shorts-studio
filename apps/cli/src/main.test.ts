import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { takeLock } from "@shorts-studio/kernel";
import { readPost } from "@shorts-studio/usecases/post-store";
import { readEvents } from "@shorts-studio/usecases/review-page/events";
import { scriptVersionOf } from "@shorts-studio/usecases/review-page/inbox";
import { challengeOf, pageOrigin } from "@shorts-studio/usecases/review-page/signature";
import { testContext } from "@shorts-studio/usecases/test/context";
import { seedPost } from "@shorts-studio/usecases/test/posts";
import { enrolledKey } from "@shorts-studio/usecases/test/signed";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { startHere } from "./cli.ts";

const MAIN = join(import.meta.dirname, "main.ts");

/** Starts `shorts-studio <args>` as a real process, with its data in `ctx`'s temporary folders. */
const start = (args: ReadonlyArray<string>, ctx = testContext()) => {
	const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", MAIN, ...args], {
		stdio: ["pipe", "pipe", "pipe"],
		env: { ...process.env, SHORTS_DATA_DIR: ctx.paths.data, SHORTS_POSTS_DIR: ctx.paths.posts },
	});
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk: Buffer) => {
		stdout += chunk.toString();
	});
	child.stderr.on("data", (chunk: Buffer) => {
		stderr += chunk.toString();
	});
	const exited = new Promise<{ code: number | null; stderr: string }>((resolve) =>
		child.on("close", (code) => resolve({ code, stderr })),
	);
	/** Resolves once stdout contains `text`. */
	const printed = (text: string) =>
		new Promise<void>((resolve) => {
			const check = () => {
				if (!stdout.includes(text)) return;
				child.stdout.off("data", check);
				resolve();
			};
			child.stdout.on("data", check);
			check();
		});
	/** What stdout holds so far. */
	const output = () => stdout;
	// A test that fails before it stops the program would leave it running for good.
	onTestFinished(() => void child.kill("SIGKILL"));
	return { child, exited, printed, output };
};

/** An MCP `initialize` request: the server answers it only once it's fully running. */
const INITIALIZE = `${JSON.stringify({
	jsonrpc: "2.0",
	id: 1,
	method: "initialize",
	params: {
		protocolVersion: "2025-11-25",
		capabilities: {},
		clientInfo: { name: "test", version: "0" },
	},
})}\n`;

describe("shorts-studio", () => {
	// Windows can't send another process SIGINT, only end it: scripts/smoke-binary.ts presses a
	// real Ctrl-C there instead.
	it.skipIf(process.platform === "win32")(
		"should exit 130 when interrupted with SIGINT",
		async () => {
			// GIVEN the MCP server running as a real process, which has answered a first request
			const { child, exited, printed } = start(["mcp", "serve"]);
			child.stdin.write(INITIALIZE);
			await printed('"id":1');

			// WHEN it receives SIGINT
			child.kill("SIGINT");

			// THEN it stops cleanly with the interrupted exit code
			expect((await exited).code).toBe(130);
		},
		15_000,
	);

	it("should exit 2 when a command is called with a flag it doesn't have", async () => {
		// GIVEN no running process
		// WHEN a command is given an unknown flag
		const { exited } = start(["post", "list", "--colour", "red"]);

		// THEN it exits with the usage code
		expect((await exited).code).toBe(2);
	}, 15_000);

	it("should exit 2 with one JSON object when a group of commands gets no command, with --json", async () => {
		// GIVEN no running process
		// WHEN `post` is run with no command after it, asking for JSON
		const { exited, child } = start(["post", "--json"]);
		let stdout = "";
		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk.toString();
		});

		// THEN it exits with the usage code, and stdout is one usage error object
		expect((await exited).code).toBe(2);
		expect((JSON.parse(stdout) as { error: { code: string } }).error.code).toBe("usage");
	}, 15_000);

	it("should exit 0 and end its help with where to start when given no command", async () => {
		// GIVEN no running process
		// WHEN shorts-studio is run with no arguments
		const { exited, child } = start([]);
		let stdout = "";
		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk.toString();
		});

		// THEN it exits 0, and its help ends with the START HERE block
		const { code, stderr } = await exited;
		expect(code, stderr).toBe(0);
		expect(stripVTControlCharacters(stdout).trimEnd().endsWith(startHere(false))).toBe(true);
	}, 15_000);

	it("should print the version package.json declares", async () => {
		// GIVEN the version the release wrote into package.json
		const { version } = pkg;

		// WHEN the CLI is asked for its version
		const { exited, printed } = start(["--version"]);

		// THEN it prints that version and exits 0; an early exit fails at once, showing stderr
		const shown = await Promise.race([printed(version).then(() => true), exited.then(() => false)]);
		const { code, stderr } = await exited;
		expect(code, stderr).toBe(0);
		expect(shown).toBe(true);
	}, 15_000);

	// Windows can only end another process, never ask it to stop.
	it.skipIf(process.platform === "win32")(
		"should finish recording a signed batch, its event too, before a SIGTERM ends review serve",
		async () => {
			// GIVEN a script waiting for approval on a page served by a real process
			const slug = "2026-12-29-stop";
			const ctx = testContext();
			await seedPost(ctx, slug, { script: { file: "script.md", hash: "s" } });
			const key = await enrolledKey(ctx);
			const version = await Effect.runPromise(
				scriptVersionOf(ctx, await Effect.runPromise(readPost(ctx, slug))),
			);
			const { child, exited, printed, output } = start(["review", "serve", "--post", slug], ctx);
			await printed("Ctrl-C");
			const address = /http:\S+/u.exec(output())?.[0] ?? "";
			const { origin, port } = new URL(address);
			const post = (path: string, body: unknown) =>
				fetch(`${address}${path}`, {
					method: "POST",
					headers: { "content-type": "application/json", origin },
					body: JSON.stringify(body),
				});
			// AND another command holding the events file, so the batch stops between the post and its event
			const lock = await Effect.runPromise(
				takeLock(join(ctx.paths.data, "review", "events.lock"), "test"),
			);
			onTestFinished(lock.release);
			const recorded = async () =>
				(await Effect.runPromise(readPost(ctx, slug))).script?.approvedVia;

			// WHEN the process is told to stop once the approval is in the post
			const { nonce } = (await (await post("api/challenge", {})).json()) as { nonce: string };
			const batch = JSON.stringify({ items: [{ kind: "approve-script", post: slug, version }] });
			const assertion = key.assert(challengeOf(nonce, batch), pageOrigin(Number(port)));
			const answer = post("api/submit", { nonce, batch, assertion }).catch(() => undefined);
			let answered = false;
			void answer.finally(() => {
				answered = true;
			});
			while (!answered && (await recorded()) === undefined) await sleep(10);
			expect(answered, "the batch ended before the stop").toBe(false);
			child.kill("SIGTERM");
			lock.release();

			// THEN it exits as interrupted, with the approval and its event both recorded
			expect((await exited).code).toBe(130);
			await answer;
			expect(await recorded()).toBe("page");
			expect(await Effect.runPromise(readEvents(ctx))).toMatchObject([{ seq: 1, posts: [slug] }]);
		},
		15_000,
	);

	it("should end with its MCP client although an agent started the review page", async () => {
		// GIVEN the MCP server, asked by an agent for the review page
		const { child, exited, printed } = start(["mcp", "serve"]);
		child.stdin.write(INITIALIZE);
		await printed('"id":1');
		const send = (message: object) =>
			child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
		send({ method: "notifications/initialized" });
		send({
			id: 2,
			method: "tools/call",
			params: { name: "review_serve", arguments: { inStage: "draft" } },
		});
		await printed("http://localhost:");

		// WHEN the chat app closes the connection
		child.stdin.end();

		// THEN the process ends, and the page with it
		const { code, stderr } = await exited;
		expect(code, stderr).toBe(0);
	}, 15_000);
});
