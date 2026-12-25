// A transcript on disk for use case tests, recorded in post.json as `audio transcribe` records
// it: by the hash of its bytes, so caption edits made on it apply.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Word } from "@shorts-studio/domain/post";
import { hashBytes } from "@shorts-studio/kernel";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { postDir, updatePost } from "../post-store.ts";
import { type PostFields, seedUpToDate } from "./posts.ts";

/** A steady speaker: words of 0.3 s with 0.05 s between them, so captions hold four. */
export const steadyWords = (count: number, text = (i: number) => `w${i}`): Array<Word> =>
	Array.from({ length: count }, (_, i) => ({
		text: text(i),
		start: i * 0.35,
		end: i * 0.35 + 0.3,
	}));

/** `words` as transcript.json holds them. */
const transcriptBytes = (words: ReadonlyArray<Word>): Uint8Array =>
	new TextEncoder().encode(
		JSON.stringify({ language: "en", text: words.map((w) => w.text).join(" "), words }),
	);

/**
 * A post seeded up to date (`seedUpToDate`) whose transcript.json holds `words`, recorded by its
 * hash before anything is cut from it, so its beats and draft count as made from it.
 */
export const seedWithTranscript = async (
	ctx: Context,
	slug: string,
	fields: PostFields,
	words: ReadonlyArray<Word>,
) => {
	const bytes = transcriptBytes(words);
	if (fields.transcript === undefined) throw new Error("seedWithTranscript needs a transcript");
	const post = await seedUpToDate(ctx, slug, {
		...fields,
		transcript: { ...fields.transcript, hash: hashBytes(bytes) },
	});
	writeFileSync(join(postDir(ctx, slug), "transcript.json"), bytes);
	return post;
};

/**
 * Writes `words` as the post's transcript.json and records its hash, as transcribing does. What
 * was cut from the old one is out of date after.
 */
export const writeTranscript = (ctx: Context, slug: string, words: ReadonlyArray<Word>) => {
	const bytes = transcriptBytes(words);
	writeFileSync(join(postDir(ctx, slug), "transcript.json"), bytes);
	const hash = hashBytes(bytes);
	return Effect.runPromise(
		updatePost(ctx, slug, "test", (post) =>
			Effect.succeed({
				...post,
				...(post.transcript === undefined ? {} : { transcript: { ...post.transcript, hash } }),
			}),
		),
	).then(() => hash);
};
