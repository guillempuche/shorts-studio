// `image generate --try`: one image per model for each chosen beat, from the same prompt and seed,
// made beside the beat's image instead of in its place. The user compares them (`post history`)
// and picks one (`attempt pick`). A try never changes the beat's image or seed, so the post's
// draft and next steps stay as they were.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf, type HistoryLine } from "@shorts-studio/domain/attempts";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { approvedReferences, type Beat, type Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { imageInputHash, rerolledSeed, seedOf } from "../freshness.ts";
import type { NamedModel } from "../models.ts";
import { postDir } from "../post-store.ts";
import { beatsNamed, fetchSavedFix, type Step } from "./image-requests.ts";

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

/**
 * Plans one try per chosen beat and model: resume the beat's saved try when it's that one, skip a
 * model whose image for this prompt and seed is already the beat's or in its history, else
 * generate. With `reroll`, each tries the beat's next seed, which stays unsaved.
 */
export const planTries = (
	ctx: Context,
	models: ReadonlyArray<NamedModel>,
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
			const references = approvedReferences(post, beat);
			const hashOf = (model: NamedModel) => imageInputHash(ctx, model.name, beat, seed, references);
			// A saved try for none of these models is still fetched first, once, by the first.
			const savedElse =
				beat.pending !== undefined && models.every((m) => beat.pending?.inputHash !== hashOf(m));
			return models.map((model, i) => {
				const inputHash = hashOf(model);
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
				} satisfies Step;
			});
		});
};
