// The review page's submissions, one line each in the data folder's `review/events.jsonl`: which
// posts a confirmed batch changed, and when. `review wait` reads it to learn that the user decided;
// what they decided it reads from the posts themselves, since anything can write this file.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { appendText, ensureDir, lockBusy, readJsonLines, withLock } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { reviewFolder } from "./passkeys.ts";

export const ReviewEvent = Schema.Struct({
	/** Counts up from 1, so `review wait --since` picks up where an earlier wait stopped. */
	seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
	at: Schema.String,
	batch: Schema.String,
	/** The passkey's id, or `computer`. */
	passkey: Schema.String,
	posts: Schema.Array(Schema.String),
});
export type ReviewEvent = typeof ReviewEvent.Type;

const eventsFile = (ctx: Context): string => join(reviewFolder(ctx), "events.jsonl");

const FIXES = {
	missing: "The review events file was removed while it was read; run it again.",
	cutOff:
		"A submission was cut off while it was written. Remove that last line: the posts hold what was recorded.",
	badLine:
		"Remove that line: the posts hold what was recorded, so review wait only misses a wake-up.",
	skipUnendedLast: true,
};

/** For a new submission, which isn't recorded while the file can't be read. */
const FIXES_BEFORE_ADDING = {
	...FIXES,
	cutOff:
		"An earlier submission was cut off while it was written. Remove that last line, then confirm again.",
	badLine: "Remove that line, then confirm again: the posts hold what was recorded before.",
};

/** Every submission so far, oldest first. */
export const readEvents = (ctx: Context, fixes: typeof FIXES = FIXES) =>
	Effect.suspend(() =>
		existsSync(eventsFile(ctx))
			? Effect.map(readJsonLines(eventsFile(ctx), ReviewEvent, fixes), (lines) => lines.entries)
			: Effect.succeed([] as ReadonlyArray<ReviewEvent>),
	);

/** The last submission's number, or 0: where a wait that starts now begins. */
export const lastSeq = (ctx: Context, fixes?: typeof FIXES) =>
	Effect.map(readEvents(ctx, fixes), (events) => events.at(-1)?.seq ?? 0);

/** Records a submission that changed `posts`, numbered after the last one. */
export const appendEvent = (ctx: Context, event: Omit<ReviewEvent, "seq" | "at">) =>
	ensureDir(reviewFolder(ctx)).pipe(
		Effect.andThen(
			withLock(
				join(reviewFolder(ctx), "events.lock"),
				"review page",
				lockBusy("The review events file"),
				Effect.gen(function* () {
					const seq = (yield* lastSeq(ctx, FIXES_BEFORE_ADDING)) + 1;
					const line: ReviewEvent = { seq, at: ctx.now().toISOString(), ...event };
					yield* appendText(eventsFile(ctx), `${JSON.stringify(line)}\n`);
					return line;
				}),
				{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
			),
		),
	);
