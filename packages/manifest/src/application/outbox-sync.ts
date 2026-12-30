// Bringing a post's copies in the outbox in step after a command changed it. Render, posts and
// review change what the outbox should hold, but the outbox is publishing's: they ask through
// this service, which publishing implements (packages/usecases/src/outbox.ts) and the app
// provides.

import { Context, type Effect, Schema } from "effect";
import type { Context as RunContext } from "./context.ts";

/** The optional output field, spread into an operation's output struct. */
export const OutboxField = {
	/** Why the post's copies in the outbox couldn't be brought in step: the command still did its work. */
	outboxWarning: Schema.optionalKey(Schema.String),
};

/** The warning as a line of a command's text, when there's one. */
export const outboxWarningLines = (warning: string | undefined): ReadonlyArray<string> =>
	warning === undefined ? [] : [`Outbox: ${warning}`];

/** Brings a post's outbox in step; never fails, since the command that called it did its work. */
export class OutboxSync extends Context.Service<
	OutboxSync,
	{
		/** `{}`, or `{ outboxWarning }` saying how to try again. Spread into the command's result. */
		sync(
			ctx: RunContext,
			slug: string,
			command: string,
		): Effect.Effect<{ readonly outboxWarning?: string }>;
	}
>()("shorts-studio/OutboxSync") {}

/** Brings the post's outbox in step after `command` changed it. */
export const syncOutbox = (ctx: RunContext, slug: string, command: string) =>
	OutboxSync.use((outbox) => outbox.sync(ctx, slug, command));
