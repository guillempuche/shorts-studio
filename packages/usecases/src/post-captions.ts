// A post's captions as the draft shows them: the transcript's words, grouped, with the caption
// edits made on that very transcript. The edits are matched against the hash of the bytes read
// here, not post.json's record, so a transcription cut short after writing new words can't put
// old edits on them.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { type EditedCaption, editedCaptions, editsFor } from "@shorts-studio/domain/caption-edits";
import { fail } from "@shorts-studio/domain/errors";
import type { CaptionEdits } from "@shorts-studio/domain/manifest/caption-edits";
import { type Post, Transcript, type Word } from "@shorts-studio/domain/post";
import { Effect, Schema } from "effect";
import type { Context } from "./context.ts";
import { hashBytes, readText } from "./files.ts";
import { TRANSCRIPT_FILE } from "./operations/audio.ts";
import { postDir } from "./post-store.ts";

/** The transcript and the hash of the bytes it was read from, as `fileHash` would give it. */
export const readTranscriptWithHash = Effect.fnUntraced(function* (ctx: Context, slug: string) {
	const file = join(postDir(ctx, slug), TRANSCRIPT_FILE);
	const fix = `Transcribe it again: audio transcribe --post ${slug} --force`;
	const text = yield* readText(file, fix);
	const transcript = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Transcript), {
		errors: "all",
	})(text).pipe(Effect.mapError((error) => fail("failed", `${file}: ${error.message}`, fix)));
	return { transcript, hash: hashBytes(new TextEncoder().encode(text)) };
});

export interface PostCaptions {
	/** The transcript's own words, numbered by their place; none for music or before transcribing. */
	readonly words: ReadonlyArray<Word>;
	/** The hash of the transcript read, or undefined when there's none. */
	readonly transcriptHash: string | undefined;
	/** The edits that apply to that transcript. */
	readonly edits: CaptionEdits | undefined;
	readonly captions: ReadonlyArray<EditedCaption>;
}

/** The captions of `post`. Music has no words to show. */
export const postCaptions = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const hasWords =
		post.audio?.kind === "speech" && existsSync(join(postDir(ctx, post.slug), TRANSCRIPT_FILE));
	if (!hasWords) {
		const none: PostCaptions = {
			words: [],
			transcriptHash: undefined,
			edits: undefined,
			captions: [],
		};
		return none;
	}
	const { transcript, hash } = yield* readTranscriptWithHash(ctx, post.slug);
	const edits = editsFor(post.captionEdits, hash);
	const read: PostCaptions = {
		words: transcript.words,
		transcriptHash: hash,
		edits,
		captions: editedCaptions(transcript.words, edits),
	};
	return read;
});
