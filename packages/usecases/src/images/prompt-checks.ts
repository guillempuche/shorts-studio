// Story's PromptChecks, answered with the image model in use: its maker's advice on prompt length,
// and whether it reads a negative prompt.

import { promptWarnings } from "@shorts-studio/domain/prompt-checks";
import type { Context } from "@shorts-studio/manifest";
import { Effect, Layer } from "effect";
import { avoidRouteOf } from "../image-look.ts";
import { modelNameFor, modelsFor } from "../models.ts";
import { PromptChecks, type PromptPatch } from "../story/ports.ts";
import { ImageMaker } from "./ports.ts";

/**
 * What image models' makers warn against in the prompts given, per beat, against the length the
 * image model in use reads best. Saved all the same: the user may know better.
 */
const promptWarningsOf = (ctx: Context, patches: ReadonlyArray<PromptPatch>) =>
	Effect.gen(function* () {
		const maker = yield* ImageMaker;
		const model = (yield* modelsFor(ctx, maker, "image"))[modelNameFor(ctx, maker, "image")];
		return patches.flatMap(({ beat, prompt }) =>
			prompt === undefined
				? []
				: promptWarnings(prompt, {
						maxWords: model?.promptWords,
						drawsNegatives: model === undefined || avoidRouteOf(model) === "omitted",
					}).map((warning) => `Beat ${beat}: ${warning}`),
		);
	}).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

/** The PromptChecks service, built on the ImageMaker port. */
export const promptChecksLayer = Layer.effect(
	PromptChecks,
	Effect.gen(function* () {
		const services = yield* Effect.context<ImageMaker>();
		return PromptChecks.of({
			warningsOf: (ctx, patches) =>
				promptWarningsOf(ctx, patches).pipe(Effect.provideContext(services)),
		});
	}),
);
