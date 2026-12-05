// Writing a stream of frames into a program's stdin (ffmpeg reading a text layer), as Effects.
// The program is a scoped resource: however the run ends (done, failed, Ctrl-C), it is stopped
// and waited for before the scope closes, so a render slot never frees while it still runs.

import type { ShortsError } from "@shorts-studio/domain/errors";
import { Duration, Effect, Stream } from "effect";
import { LET_GO_TIMEOUT_MS, type PipedProcess } from "./process.ts";

export interface PipedExit {
	readonly code: number | null;
	readonly stderrTail: string;
}

/**
 * Waits until the program takes more, or until it can't: its stdin closed or it exited. A
 * program that's gone never drains its stdin, and the pipe may have closed before this listens.
 */
const writable = (proc: PipedProcess) =>
	Effect.callback<void>((resume) => {
		const { stdin } = proc;
		if (stdin.destroyed) return resume(Effect.void);
		let waiting = true;
		const forget = () => {
			waiting = false;
			stdin.off("drain", done);
			stdin.off("close", done);
		};
		const done = () => {
			if (!waiting) return;
			forget();
			resume(Effect.void);
		};
		stdin.on("drain", done);
		stdin.on("close", done);
		void proc.exited.then(done);
		return Effect.sync(forget);
	});

const writeFrame = (proc: PipedProcess, pixels: Uint8Array) =>
	Effect.suspend(() =>
		proc.stdin.destroyed || proc.stdin.write(pixels) ? Effect.void : writable(proc),
	);

/** Stops the program unless it already exited, then waits a bounded time for it to go. */
const stopAndWait = (proc: PipedProcess): Effect.Effect<void> =>
	Effect.sync(proc.stop).pipe(
		Effect.andThen(Effect.promise(() => proc.exited)),
		Effect.timeoutOrElse({
			duration: Duration.millis(2 * LET_GO_TIMEOUT_MS),
			orElse: () => Effect.void,
		}),
		Effect.asVoid,
	);

/**
 * Runs `start` and writes `frames` into it, then closes its stdin and waits for it to exit.
 * Fails when the frames fail (the program is stopped first). A program that exits before reading
 * every frame (ffmpeg's `-shortest`) just ends the writing; its exit code is the caller's to judge.
 */
export const pipeFrames = Effect.fnUntraced(function* (
	start: Effect.Effect<PipedProcess, ShortsError>,
	frames: Stream.Stream<Uint8Array, ShortsError>,
) {
	const proc = yield* Effect.acquireRelease(start, (proc, exit) =>
		exit._tag === "Success" ? Effect.void : stopAndWait(proc),
	);
	yield* frames.pipe(
		Stream.takeWhile(() => !proc.stdin.destroyed),
		Stream.runForEach((pixels) => writeFrame(proc, pixels)),
	);
	proc.stdin.end();
	return yield* Effect.promise((): Promise<PipedExit> => proc.exited);
}, Effect.scoped);
