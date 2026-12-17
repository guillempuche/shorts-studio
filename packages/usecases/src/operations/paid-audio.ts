// What `audio voice` and `audio music` check before they pay, and after: the script is the one the
// user approved, the run may spend, and what came back isn't silent.

import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";

import type { Context } from "../context.ts";
import { requireKey } from "../inputs.ts";
import { settingsRefusal } from "../ledger.ts";
import type { RunMode } from "../operation.ts";
import { MediaTools } from "../ports.ts";
import { updatePost } from "../post-store.ts";
import type { KeySpec } from "../run-context.ts";
import { userStep } from "../steps.ts";
import { SILENT_DB } from "./source.ts";

/**
 * Fails unless the user approved the script as it is now. Only its text counts: the audio and
 * the image prompts come after it, and the user approves them again before images.
 */
export const checkScriptApproved = (
	post: Post,
	command: string,
): Effect.Effect<void, ShortsError> => {
	const script = post.script;
	if (script?.approvedHash !== undefined && script.approvedHash === script.hash) return Effect.void;
	return Effect.fail(
		fail(
			"needs-approval",
			script?.approvedHash === undefined
				? `${post.slug}'s script isn't approved, so ${command} spent nothing.`
				: `${post.slug}'s script changed since the user approved it, so ${command} spent nothing.`,
			`Ask the user to read it and approve it in their own terminal: script approve --post ${post.slug}`,
			[
				userStep(
					`script approve --post ${post.slug}`,
					"the user's decision, in their own terminal",
				),
			],
		),
	);
};

/**
 * Fails before anything is sent when the real run can't go ahead: a setting that can't be used or
 * a missing key, only when it would pay, and, without the CLI's `--yes`, a run that turned out to
 * cost money.
 */
export const checkCanPay = Effect.fnUntraced(function* (
	ctx: Context,
	keys: ReadonlyArray<KeySpec>,
	pays: boolean,
	mode: RunMode,
) {
	if (!pays) return;
	const refusal = settingsRefusal(ctx);
	if (refusal !== undefined) return yield* refusal;
	yield* Effect.forEach(keys, (key) => requireKey(ctx, key), { discard: true });
	if (!mode.confirmed) {
		return yield* fail(
			"needs-confirmation",
			"This now costs money, and its estimate wasn't confirmed; nothing was spent.",
			"Run the same command again to see the estimate; if it fits, run it with --yes.",
		);
	}
});

/**
 * The post with its AI audio (`audio`) or bed (`music`) marked as made from the script as it is
 * now: run again for a script that changed outside what's spoken, the audio came out the same.
 */
export const markFromScript = (ctx: Context, post: Post, slot: "audio" | "music") => {
	const made = post[slot];
	const script = post.script?.hash;
	if (made === undefined || script === undefined || made.fromScript === script) {
		return Effect.succeed(post);
	}
	return updatePost(ctx, post.slug, "audio", (current) => {
		const now = current[slot];
		return Effect.succeed(
			now === undefined ? current : { ...current, [slot]: { ...now, fromScript: script } },
		);
	});
};

/** Fails when `file` is silent, as `source import` refuses silent audio. Its cost was counted. */
export const refuseSilent = Effect.fnUntraced(function* (file: string, what: string) {
	const peak = yield* (yield* MediaTools).peakDb(file);
	if (peak > SILENT_DB) return;
	return yield* fail(
		"provider",
		`${what} came back silent (its loudest point is ${peak.toFixed(0)} dBFS).`,
		"Its cost was counted. Check the voice or prompt with the provider, then run it again.",
	);
});
