// Running `image generate` in a test: a plain call with only the flags a test sets, and a run cut
// short while it waits for the image, which leaves a paid request saved and not fetched.

import type { Context } from "@shorts-studio/manifest";
import { Effect, Fiber } from "effect";
import { vi } from "vitest";
import { imageGenerate } from "../operations/image.ts";
import type { FakeImageMaker, fakePorts } from "./fakes.ts";

export interface ImageFlags {
	readonly beat?: string;
	readonly reroll?: boolean;
	readonly model?: string;
	readonly try?: boolean;
	readonly experiment?: string;
	readonly world?: string;
}

/**
 * `image generate` on `post` with `flags`, confirmed as the CLI's `--yes` confirms it; with
 * `dryRun`, the dry run its `--dry-run` asks for.
 */
export const generateImages = (
	ctx: Context,
	post: string,
	flags: ImageFlags = {},
	dryRun = false,
) =>
	imageGenerate.run(
		{
			post,
			beat: flags.beat,
			reroll: flags.reroll ?? false,
			model: flags.model,
			try: flags.try ?? false,
			world: flags.world,
			experiment: flags.experiment,
		},
		ctx,
		{ dryRun, confirmed: true, ...(dryRun ? { beforeApproval: true as const } : {}) },
	);

/**
 * Runs `image generate` with `flags`, then cuts it short while it waits for the image, so the
 * request is saved in post.json and paid for, but not fetched.
 */
export const leaveRequestSaved = async (
	ctx: Context,
	post: string,
	maker: FakeImageMaker,
	ports: ReturnType<typeof fakePorts>,
	flags: ImageFlags,
) => {
	maker.answer = "never";
	const waits = maker.waits;
	const fiber = Effect.runFork(generateImages(ctx, post, flags).pipe(Effect.provide(ports)));
	await vi.waitUntil(() => maker.waits === waits + 1);
	await Effect.runPromise(Fiber.interrupt(fiber));
	maker.answer = "image";
};
