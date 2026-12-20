// Each world a post uses, as post show lists it: its beats, its pictures, and the beats whose image
// was made before the world's style or model changed.

import type { AttemptLine } from "@shorts-studio/domain/attempts";
import { type WorldName, worldNameOf } from "@shorts-studio/domain/manifest/world";
import { type Post, worldsInUse } from "@shorts-studio/domain/post";
import { Effect, Result } from "effect";
import type { Context } from "../context.ts";
import { sentWorldOf, styleOf } from "../image-look.ts";
import { usableWorld } from "../worlds.ts";

/** A world a post's beats use, as `post show` reports it. */
export interface WorldState {
	readonly name: WorldName;
	readonly beats: ReadonlyArray<number>;
	/** Its picture files now; the approval says which go. */
	readonly pictures: ReadonlyArray<string>;
	/** Its file is gone, or can't be used: runs on the post stop until it's fixed. */
	readonly problem?: string;
	/**
	 * Beats whose current image was made with another style or model than the world gives now.
	 * Still current: `--reroll` makes them again, when the user wants the new look.
	 */
	readonly restyled: ReadonlyArray<number>;
}

/**
 * Each world `post`'s beats use, with its pictures and the beats made with its older text. Never
 * fails on a world's file: `post show` must work to say what's wrong with it.
 */
export const worldStates = Effect.fn("worlds.states")(function* (
	ctx: Context,
	post: Post,
	attempts: ReadonlyArray<AttemptLine>,
) {
	const beats = post.beats?.items ?? [];
	return yield* Effect.forEach(worldsInUse(post), (name) =>
		Effect.gen(function* () {
			const inWorld = beats.filter((beat) => worldNameOf(post, beat) === name);
			const read = yield* Effect.result(usableWorld(ctx, name));
			if (Result.isFailure(read)) {
				return {
					name,
					beats: inWorld.map((beat) => beat.index),
					pictures: [],
					problem: read.failure.message,
					restyled: [],
				} satisfies WorldState;
			}
			const world = read.success;
			const style = styleOf(ctx, sentWorldOf(world));
			// The model a plain run uses now: the world's, else config.json's when it names one.
			const model = world.world.model ?? ctx.config.image?.model;
			const restyled = inWorld.flatMap((beat) => {
				const made = attempts.find((line) => line.id === beat.image?.attempt);
				if (made === undefined || beat.image?.source !== "generated") return [];
				const sameLook =
					made.world === name &&
					made.style === style &&
					(model === undefined || made.model === model);
				return sameLook ? [] : [beat.index];
			});
			return {
				name,
				beats: inWorld.map((beat) => beat.index),
				pictures: world.pictures.map((picture) => picture.file),
				restyled,
			} satisfies WorldState;
		}),
	);
});
