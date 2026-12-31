// A post's finished audio files: what was imported, an AI voice-over, AI music. Each is kept under a
// name from its content and never written over, so whatever reads the file post.json recorded, a
// render that waited for its turn or a transcription, reads the audio it was recorded with.

import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
	ensureDir,
	fail,
	fileHash,
	MediaTools,
	renameIntoPlace,
	type ShortsError,
} from "@shorts-studio/kernel";
import { audioFile } from "@shorts-studio/manifest";
import { Effect } from "effect";

/**
 * Audio whose loudest point is at or below this, in dBFS, counts as silent. Speech and music
 * peak far above it, and digital silence reads about −91; a silent post would only be paid
 * for at transcription and found out at 0 words.
 */
export const SILENT_DB = -60;

/** A track to keep: what makes it, and how a silent one is refused. */
interface NewAudio<R> {
	readonly kind: Parameters<typeof audioFile>[0];
	/** What errors call it, such as the file the user gave: they never name the temporary one. */
	readonly name: string;
	/** Writes the track to `output`, an absolute path that ends in .m4a. */
	readonly make: (output: string) => Effect.Effect<void, ShortsError, R>;
	/** The refusal of a track whose loudest point, in dBFS, is `peak`. */
	readonly silent: (peak: number) => ShortsError;
}

/**
 * Makes a track and keeps it in the post's folder `dir`. The same track is the same file: one
 * already there is left as it is, unless it was damaged. A track that fails or is silent leaves
 * nothing behind.
 */
export const keepAudio = Effect.fnUntraced(function* <R>(
	dir: string,
	{ kind, name, make, silent }: NewAudio<R>,
) {
	const media = yield* MediaTools;
	yield* ensureDir(join(dir, "audio"));
	// A name of its own, so two runs at once never write one file.
	const tmp = join(dir, "audio", `${kind}.${randomUUID()}.tmp.m4a`);
	const named = Effect.mapError((error: ShortsError) =>
		error.message.includes(tmp)
			? fail(error.code, error.message.replaceAll(tmp, name), error.fix, error.nextSteps)
			: error,
	);
	return yield* Effect.gen(function* () {
		yield* make(tmp).pipe(named);
		const peak = yield* media.peakDb(tmp).pipe(named);
		if (peak <= SILENT_DB) return yield* silent(peak);
		const durationSec = yield* media.duration(tmp).pipe(named);
		const hash = yield* fileHash(tmp);
		const file = audioFile(kind, hash);
		const target = join(dir, file);
		const isThere = existsSync(target) && (yield* fileHash(target)) === hash;
		if (!isThere) {
			yield* renameIntoPlace(tmp, target, `Check that ${dir} is writable, then run it again.`);
		}
		return { file, hash, durationSec };
	}).pipe(Effect.ensuring(Effect.sync(() => rmSync(tmp, { force: true }))));
});
