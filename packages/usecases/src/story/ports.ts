// What story asks of the contexts above it. Images implements these and the app provides them, so
// story never imports images.

import type { Context as RunContext } from "@shorts-studio/manifest";
import { Context, type Effect } from "effect";

/** A beat's new prompt, as beat set saves it. */
export interface PromptPatch {
	readonly beat: number;
	readonly prompt?: string | undefined;
}

/** Checks image prompts against the image model in use. */
export class PromptChecks extends Context.Service<
	PromptChecks,
	{
		/**
		 * What image models' makers warn against in the prompts given, one line per warning, each
		 * naming its beat. None when the model in use can't be read: the prompts are saved all the same.
		 */
		warningsOf(
			ctx: RunContext,
			patches: ReadonlyArray<PromptPatch>,
		): Effect.Effect<ReadonlyArray<string>>;
	}
>()("shorts-studio/PromptChecks") {}
