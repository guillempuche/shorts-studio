import { Effect, Fiber, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { fail } from "../domain/errors.ts";
import { pipeFrames } from "./piped.ts";
import { type PipedProcess, startPiped } from "./process.ts";

/** Starts a short Node script that reads its stdin. */
const node = (script: string) =>
	Effect.tryPromise({
		try: () => startPiped(process.execPath, ["-e", script]),
		catch: () => fail("missing-tool", "node didn't start", "-"),
	});

/** `count` frames of `size` bytes each. */
const frames = (count: number, size: number) =>
	Stream.range(1, count).pipe(Stream.map(() => new Uint8Array(size)));

/** Counts the bytes it reads, slowly, then prints the total. */
const SLOW_COUNTER = `
let bytes = 0;
process.stdin.on("data", (chunk) => {
	bytes += chunk.length;
	process.stdin.pause();
	setTimeout(() => process.stdin.resume(), 1);
});
process.stdin.on("end", () => { process.stderr.write(String(bytes)); });
`;

describe("pipeFrames", () => {
	it("should hand a slow reader every byte, waiting for it rather than buffering ahead", async () => {
		// GIVEN a reader that pauses after every chunk
		// WHEN 8 frames of 256 KiB are written to it: each overfills the pipe, so each one waits. Not
		// many more: on Windows, the reader's 1 ms pause per chunk lasts about 15 ms.
		const exit = await Effect.runPromise(pipeFrames(node(SLOW_COUNTER), frames(8, 262_144)));

		// THEN it read all of them and exited cleanly
		expect(exit).toEqual({ code: 0, stderrTail: String(8 * 262_144) });
	});

	it("should end quietly when the reader exits before the last frame", async () => {
		// GIVEN a reader that takes one chunk, then exits 0, as ffmpeg does with -shortest
		const exitsEarly = `process.stdin.once("data", () => process.exit(0));`;

		// WHEN far more frames than it reads are written
		const exit = await Effect.runPromise(pipeFrames(node(exitsEarly), frames(200, 262_144)));

		// THEN the writing stops without an EPIPE failure, and its exit code is returned
		expect(exit.code).toBe(0);
	});

	it("should stop the reader and wait for it when the frames fail", async () => {
		// GIVEN frames that fail after the fifth
		const failing = Stream.concat(
			frames(5, 1024),
			Stream.fail(fail("failed", "Takumi stopped", "-")),
		);
		// AND a reader that would otherwise wait for more forever
		const reader = `process.stdin.resume(); setInterval(() => {}, 1000);`;

		// WHEN they are piped
		const error = await Effect.runPromise(Effect.flip(pipeFrames(node(reader), failing)));

		// THEN the failure comes back, after the reader is gone
		expect(error.message).toBe("Takumi stopped");
	});

	it("should stop the reader, and wait for it, when the run is interrupted", async () => {
		// GIVEN a reader that never ends, fed frames forever
		let started: PipedProcess | undefined;
		const reader = node(`process.stdin.resume(); setInterval(() => {}, 1000);`).pipe(
			Effect.tap((proc) => Effect.sync(() => (started = proc))),
		);
		const fiber = Effect.runFork(pipeFrames(reader, Stream.forever(frames(1, 1024))));
		await new Promise((resolve) => setTimeout(resolve, 200));

		// WHEN the run is interrupted
		await Effect.runPromise(Fiber.interrupt(fiber));

		// THEN the reader had already exited by the time the interruption finished
		const settled = await Promise.race([
			started?.exited.then(() => "exited"),
			new Promise((resolve) => setImmediate(() => resolve("still running"))),
		]);
		expect(settled).toBe("exited");
	});
});
