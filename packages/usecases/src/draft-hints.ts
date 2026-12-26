// Each beat's draft hints, from its world's file: part of the draft's own inputs, and what the
// renderer moves, grades and cuts it by. Only the world's JSON is read, never its pictures, since
// every operation's next step asks for them through `freshnessOf`.

import { type WorldName, worldNameOf } from "@shorts-studio/domain/manifest/world";
import type { DraftHints, World } from "@shorts-studio/domain/manifest/world-file";
import { type Beat, type Post, worldsInUse } from "@shorts-studio/domain/post";
import { hintsOfWorld } from "@shorts-studio/domain/world";
import { Effect, Result } from "effect";
import type { Context } from "./context.ts";
import { readWorldFile, type UnreadableWorld, usableEntry, worldsInUseOf } from "./worlds.ts";

/** Each beat's hints, in the order of the post's beats; undefined for a beat without any. */
export type BeatHints = ReadonlyArray<DraftHints | undefined>;

/** No beat has hints, as every draft rendered before worlds had them. */
export const NO_HINTS: BeatHints = [];

/** The hints, or every world in use that can't be read. */
export type KnownHints = Result.Result<BeatHints, ReadonlyArray<UnreadableWorld>>;

/** Whether any beat has hints. */
export const hasHints = (hints: BeatHints): boolean => hints.some((hint) => hint !== undefined);

/** Each of the post's beats' hints, from `worlds`; undefined for a beat whose world isn't there. */
const hintsFrom = (
	post: Post,
	worlds: ReadonlyArray<{ readonly name: WorldName; readonly world: World }>,
): BeatHints => {
	const hintsByWorld = new Map(worlds.map(({ name, world }) => [name, hintsOfWorld(world)]));
	return (post.beats?.items ?? []).map((beat) => {
		const name = worldNameOf(post, beat);
		return name === undefined ? undefined : hintsByWorld.get(name);
	});
};

/**
 * Each beat's hints, from its own world, else its post's. A world whose file is gone fails
 * `not-found`, and a broken one `usage`, each naming the fix.
 */
export const beatHintsOf = Effect.fn("draftHints.ofPost")(function* (ctx: Context, post: Post) {
	const worlds = yield* Effect.forEach(worldsInUse(post), (name) =>
		Effect.flatMap(readWorldFile(ctx, name), usableEntry),
	);
	return hintsFrom(post, worlds);
});

/** `beatHintsOf` that never fails, so `post show` always works: it gives the unreadable worlds. */
export const knownHintsOf = (ctx: Context, post: Post): Effect.Effect<KnownHints> =>
	Effect.map(worldsInUseOf(ctx, post), ([worlds, unreadable]) =>
		unreadable.length === 0 ? Result.succeed(hintsFrom(post, worlds)) : Result.fail(unreadable),
	);

/**
 * One beat's hints, reading only its own world: enough to draw it, whatever is wrong with another
 * beat's world. Fails as `beatHintsOf` does when its own can't be read.
 */
export const beatHintOf = Effect.fn("draftHints.ofBeat")(function* (
	ctx: Context,
	post: Post,
	beat: Beat,
) {
	const name = worldNameOf(post, beat);
	if (name === undefined) return undefined;
	const { world } = yield* Effect.flatMap(readWorldFile(ctx, name), usableEntry);
	return hintsOfWorld(world);
});

/** `beat`'s hints, by its place among the post's beats. */
export const hintOf = (
	post: Post,
	hints: BeatHints,
	beat: Pick<Beat, "index">,
): DraftHints | undefined =>
	hints[(post.beats?.items ?? []).findIndex((b) => b.index === beat.index)];
