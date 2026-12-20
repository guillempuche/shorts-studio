// Each beat's draft hints, from its world's file: part of the draft's own inputs, and what the
// renderer moves, grades and cuts it by. Only the world's JSON is read, never its pictures, since
// every operation's next step asks for them through `freshnessOf`.

import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import type { DraftHints } from "@shorts-studio/domain/manifest/world-file";
import { type Beat, type Post, worldsInUse } from "@shorts-studio/domain/post";
import { hintsOfWorld } from "@shorts-studio/domain/world";
import { Effect } from "effect";
import type { Context } from "./context.ts";
import { readWorldFile, usableEntry } from "./worlds.ts";

/** Each beat's hints, in the order of the post's beats; undefined for a beat without any. */
export type BeatHints = ReadonlyArray<DraftHints | undefined>;

/** No beat has hints, as every draft rendered before worlds had them. */
export const NO_HINTS: BeatHints = [];

/** The hints, or `unknown` when a world in use can't be read. */
export type KnownHints = BeatHints | "unknown";

/** Whether any beat has hints. */
export const hasHints = (hints: BeatHints): boolean => hints.some((hint) => hint !== undefined);

/**
 * Each beat's hints, from its own world, else its post's. A world whose file is gone fails
 * `not-found`, and a broken one `usage`, each naming the fix.
 */
export const beatHintsOf = Effect.fn("draftHints.ofPost")(function* (ctx: Context, post: Post) {
	const worlds = new Map(
		yield* Effect.forEach(worldsInUse(post), (name) =>
			readWorldFile(ctx, name).pipe(
				Effect.flatMap(usableEntry),
				Effect.map((entry) => [name, hintsOfWorld(entry.world)] as const),
			),
		),
	);
	return (post.beats?.items ?? []).map((beat) => {
		const name = worldNameOf(post, beat);
		return name === undefined ? undefined : worlds.get(name);
	}) satisfies BeatHints;
});

/** The hints, or `unknown` when a world can't be read: never fails, so `post show` always works. */
export const knownHintsOf = (ctx: Context, post: Post): Effect.Effect<KnownHints> =>
	beatHintsOf(ctx, post).pipe(Effect.orElseSucceed(() => "unknown" as const));

/** `beat`'s hints, by its place among the post's beats. */
export const hintOf = (
	post: Post,
	hints: BeatHints,
	beat: Pick<Beat, "index">,
): DraftHints | undefined =>
	hints[(post.beats?.items ?? []).findIndex((b) => b.index === beat.index)];
