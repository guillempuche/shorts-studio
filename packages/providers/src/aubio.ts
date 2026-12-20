// Beat finding with aubio's `aubiotrack`, for music posts. It's optional: without it, music is cut
// into beats of equal length, and `doctor` says so.

import { attempt, failWith } from "@shorts-studio/usecases/attempt";
import type { Check } from "@shorts-studio/usecases/ports";
import { RhythmFinder } from "@shorts-studio/usecases/rhythm-finder";
import { Effect, Layer } from "effect";
import { ProviderEnv } from "./env.ts";
import type { ProviderContext } from "./node.ts";
import { tryRun } from "./process.ts";
import { aubioFix } from "./tool-fixes.ts";

const TRACKER = "aubiotrack";

/** The beat times `aubiotrack` prints, one a line, in seconds. */
export const beatTimesOf = (stdout: string): ReadonlyArray<number> =>
	stdout
		.split("\n")
		.map((line) => Number.parseFloat(line.trim()))
		.filter((time) => Number.isFinite(time) && time >= 0);

const trackerCheck = async (ctx: ProviderContext): Promise<Check> => {
	const result = await tryRun(ctx, TRACKER, ["--help"]);
	return result === undefined
		? {
				name: "aubio",
				status: "warn",
				detail: "not found: music is cut into beats of equal length",
				fix: aubioFix(ctx.host),
			}
		: { name: "aubio", status: "ok", detail: `${TRACKER} found: music is cut on its beat` };
};

const rhythmFinder = (ctx: ProviderContext): RhythmFinder["Service"] => ({
	provider: "aubio",
	keys: [],
	checks: Effect.promise(() => trackerCheck(ctx).then((check) => [check])),
	beats: (file) =>
		attempt(
			(signal) => ctx.run(TRACKER, ["-i", file], { signal }),
			failWith("missing-tool", "Install aubio to cut music on its beat."),
		).pipe(
			Effect.map((result) => (result.code === 0 ? beatTimesOf(result.stdout) : undefined)),
			// Not installed: music falls back to beats of equal length.
			Effect.catchReason("ShortsError", "MissingTool", () => Effect.succeed(undefined)),
		),
});

export const aubioLayer = Layer.effect(RhythmFinder, ProviderEnv.useSync(rhythmFinder));
