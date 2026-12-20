// `image generate --try`: one image per model for each chosen beat, from the same prompt and seed,
// made beside the beat's image instead of in its place. The user compares them (`post history`)
// and picks one (`attempt pick`). A try never changes the beat's image or seed, so the post's
// draft and next steps stay as they were.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf, type HistoryLine } from "@shorts-studio/domain/attempts";
import { referencesFor } from "@shorts-studio/domain/continuity";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import type { SentWorld } from "../image-look.ts";
import { imageInputHash, rerolledSeed } from "../images/freshness.ts";
import { seedOf } from "../manifest/beat-seed.ts";
import type { NamedModel } from "../models.ts";
import { postDir } from "../post-store.ts";
import { beatsNamed, fetchSavedFix, type Step, sendableBy } from "./image-requests.ts";

/**
 * Refuses to try on a beat whose own request, not a try's, is paid for and not fetched: that one
 * is meant to become the beat's image, which only a plain run does.
 */
export const checkTryable = (
	ctx: Context,
	chosen: ReadonlyArray<Beat>,
	post: Post,
): Effect.Effect<void, ShortsError> => {
	const waiting = chosen.filter((b) => b.pending !== undefined && b.pending.tried !== true);
	if (waiting.length === 0) return Effect.void;
	const fetch = fetchSavedFix(ctx, post, waiting);
	const named = beatsNamed(waiting.map((b) => b.index));
	return Effect.fail(
		fail(
			"conflict",
			`${named.charAt(0).toUpperCase()}${named.slice(1)} ${waiting.length === 1 ? "has its image's request" : "have their images' requests"} already paid for and not fetched yet, so nothing was tried.`,
			`Run ${fetch.cli} first: it ${fetch.what}. Then try again.`,
		),
	);
};

/** One image a try makes for a beat: with this model, in this world (none for a beat without one). */
export interface TryOf {
	readonly model: NamedModel;
	readonly world: SentWorld | undefined;
}

/**
 * Plans one try per chosen beat and each of its `triesOf`: resume the beat's saved try when it's
 * that one, skip one whose image for this prompt and seed is already the beat's or in its history,
 * else generate. With `reroll`, each tries the beat's next seed, which stays unsaved.
 */
export const planTries = (
	ctx: Context,
	triesOf: (beat: Beat) => ReadonlyArray<TryOf>,
	post: Post,
	chosen: ReadonlyArray<Beat>,
	{ reroll, history }: { readonly reroll: boolean; readonly history: ReadonlyArray<HistoryLine> },
): ReadonlyArray<Step> => {
	const fileThere = (file: string) => existsSync(join(postDir(ctx, post.slug), file));
	const made = attemptsOf(history).filter((attempt) => attempt.job === "image");
	return chosen
		.filter((beat) => beat.prompt !== undefined)
		.flatMap((beat) => {
			const seed = reroll ? rerolledSeed(post.slug, beat) : seedOf(post.slug, beat);
			const tries = triesOf(beat).map((one) => {
				const { references, continuity } = sendableBy(
					one.model,
					referencesFor(post, beat, one.world?.name),
				);
				return {
					...one,
					references,
					continuity,
					inputHash: imageInputHash(ctx, one.model, beat, seed, references, one.world),
				};
			});
			// A saved try for none of these is still fetched first, once, by the first.
			const savedElse =
				beat.pending !== undefined &&
				tries.every((one) => beat.pending?.inputHash !== one.inputHash);
			return tries.map(({ model, world, references, continuity, inputHash }, i) => {
				const resumes = beat.pending?.inputHash === inputHash;
				const madeAlready =
					(beat.image?.inputHash === inputHash && fileThere(beat.image.file)) ||
					made.some(
						(attempt) =>
							attempt.beat === beat.index &&
							attempt.inputHash === inputHash &&
							fileThere(attempt.file),
					);
				return {
					beat,
					model,
					seed,
					inputHash,
					references,
					action: resumes ? "resume" : madeAlready ? "skip" : "generate",
					fetchesSaved: savedElse && i === 0,
					tried: true,
					world,
					...(continuity === undefined ? {} : { continuity }),
				} satisfies Step;
			});
		});
};
