// The ports the review context needs: the outside services its operations call, each an Effect
// service with one layer per provider (packages/providers).

import type { ProviderInfo } from "@shorts-studio/kernel";
import { Context, type Effect } from "effect";

/** Every port a use case may ask for. The CLI, MCP server and tests provide all of them. */
/**
 * Desktop notifications, the system's own: the review page tells the user when new decisions
 * wait. Best effort, so a machine without one loses only the nudge.
 */
export class Notifier extends Context.Service<
	Notifier,
	ProviderInfo & {
		/** Shows `title` and `body`; never fails, since a notification is only a courtesy. */
		notify(title: string, body: string): Effect.Effect<void>;
	}
>()("shorts-studio/Notifier") {}
