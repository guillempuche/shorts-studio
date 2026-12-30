// Beat finding with aubio's `aubiotrack`, for music posts. It's optional: without it, music is cut
// into beats of equal length, and `doctor` says so.

import type { Check } from "@shorts-studio/kernel";
import { attempt, aubioFix, failWith, RhythmFinder, tryRun } from "@shorts-studio/kernel";
import type { ProviderContext } from "@shorts-studio/manifest";
import { ProviderEnv } from "@shorts-studio/manifest";
import { Effect, Layer } from "effect";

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
