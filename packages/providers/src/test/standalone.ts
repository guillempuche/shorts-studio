/**
 * Runs a fake service on its own for the verify skill. Its address file exists only while it
 * listens, and the sandbox trusts it only while it answers its token (docs/worktrees.md).
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname } from "node:path";

/** Where a fake answers its token, so the sandbox can tell it from any other listener. */
export const IDENTITY_PATH = "/.well-known/shorts-fake";

/** What a fake started on its own gets: its token, and a call on each request it serves. */
export interface Standalone {
	readonly token: string;
	readonly touched: () => void;
}

/**
 * Answers the identity request and counts every request as activity. Returns true when the
 * request was the identity one, which needs nothing more.
 */
export const answerIdentity = (
	standalone: Standalone | undefined,
	req: IncomingMessage,
	res: ServerResponse,
): boolean => {
	if (standalone === undefined) return false;
	standalone.touched();
	if (req.method !== "GET" || req.url !== IDENTITY_PATH) return false;
	res.writeHead(200, { "content-type": "text/plain" });
	res.end(standalone.token);
	return true;
};

export interface StandaloneArgs {
	readonly urlFile: string | undefined;
	readonly idleMinutes: number;
}

/** `--url-file <path>` and `--idle-minutes <n>` (120 unless given). */
export const parseStandaloneArgs = (argv: ReadonlyArray<string>): StandaloneArgs => {
	const value = (flag: string) => {
		const at = argv.indexOf(flag);
		return at === -1 ? undefined : argv[at + 1];
	};
	const idle = Number(value("--idle-minutes") ?? 120);
	if (!Number.isFinite(idle) || idle <= 0)
		throw new Error("--idle-minutes takes a number above 0.");
	return { urlFile: value("--url-file"), idleMinutes: idle };
};

/**
 * Starts the fake with a fresh token, prints its address, writes the address file, and exits
 * after `idleMinutes` with no request. The file goes on any exit the process can still act on.
 */
export const runStandalone = async (
	start: (standalone: Standalone, args: StandaloneArgs) => Promise<{ readonly url: string }>,
	argv: ReadonlyArray<string> = process.argv.slice(2),
): Promise<void> => {
	const args = parseStandaloneArgs(argv);
	const { urlFile, idleMinutes } = args;
	// 32 hex characters, the only token shape scripts/dev-sandbox.sh accepts.
	const token = randomBytes(16).toString("hex");
	// Only while the file is still this fake's: a fake started later on the same file owns it now.
	const removeFile = () => {
		if (urlFile === undefined) return;
		try {
			if (readFileSync(urlFile, "utf8").split("\n")[1] === token) rmSync(urlFile, { force: true });
		} catch {
			// Already gone.
		}
	};
	const stop = () => {
		removeFile();
		process.exit(0);
	};
	let idle: NodeJS.Timeout | undefined;
	const touched = () => {
		clearTimeout(idle);
		idle = setTimeout(stop, idleMinutes * 60_000);
	};
	process.on("exit", removeFile);
	process.on("SIGTERM", stop);
	process.on("SIGINT", stop);
	process.on("SIGHUP", stop);

	const fake = await start({ token, touched }, args);
	touched();
	if (urlFile !== undefined) {
		// Written whole, so the sandbox never reads half a file.
		mkdirSync(dirname(urlFile), { recursive: true });
		const tmp = `${urlFile}.${process.pid}.tmp`;
		writeFileSync(tmp, `${fake.url}\n${token}\n`);
		renameSync(tmp, urlFile);
	}
	console.log(fake.url);
};
