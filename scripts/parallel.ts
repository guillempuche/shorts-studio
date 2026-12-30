// Runs several commands at once, so a check takes as long as its slowest part, not their sum.
//   node scripts/parallel.ts "biome check ." "syncpack lint"
//
// Each command's output is printed whole when it ends, never mixed with another's. All of them run
// to the end even when one fails, so one run shows every problem. Exits 1 if any failed.

import { spawn } from "node:child_process";

/** What one command printed, both streams in the order they came, and how it ended. */
interface Finished {
	readonly command: string;
	readonly output: string;
	readonly code: number;
}

const run = (command: string) =>
	new Promise<Finished>((done) => {
		// A shell, as in package.json's scripts: pnpm puts node_modules/.bin on PATH, and Windows
		// starts its .cmd files only through one.
		const child = spawn(command, { shell: true, stdio: ["ignore", "pipe", "pipe"] });
		let output = "";
		const collect = (chunk: string) => {
			output += chunk;
		};
		child.stdout.setEncoding("utf8").on("data", collect);
		child.stderr.setEncoding("utf8").on("data", collect);
		child.on("error", (error) => done({ command, output: String(error), code: 1 }));
		// A command a signal stopped has no code; it didn't succeed.
		child.on("close", (code) => done({ command, output, code: code ?? 1 }));
	});

const commands = process.argv.slice(2);
if (commands.length === 0) {
	console.error('Usage: node scripts/parallel.ts "<command>" "<command>" …');
	process.exit(2);
}

const finished = await Promise.all(
	commands.map(async (command) => {
		const result = await run(command);
		console.log(`${result.code === 0 ? "✓" : "✗"} ${command}`);
		if (result.output.trim() !== "") console.log(result.output.trimEnd());
		return result;
	}),
);

const failed = finished.filter((result) => result.code !== 0);
if (failed.length > 0) {
	// Named again at the end: the failure may be far up, above the others' output.
	console.error(`\nFailed: ${failed.map((result) => result.command).join(", ")}`);
	process.exitCode = 1;
}
