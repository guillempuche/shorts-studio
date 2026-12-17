// The notes folder as files: `<dir>/<slug>.md`, one per post, in a folder the user names in
// `notes.dir`, usually inside a notes app's vault.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fail } from "@shorts-studio/domain/errors";
import { fileStep, writeFileAtomic } from "@shorts-studio/usecases/files";
import { NotesFolder } from "@shorts-studio/usecases/posts/ports";
import { Effect, Layer } from "effect";

const noteFile = (dir: string, slug: string): string => join(dir, `${slug}.md`);

/**
 * Fails unless `dir` is a folder: a mistyped notes.dir shouldn't become a new folder. A folder the
 * system won't let shorts-studio read (macOS privacy settings) fails with the same fix.
 */
const checkFolder = (dir: string) =>
	fileStep(
		() => statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true,
		`Check that shorts-studio may read ${dir}, or set notes.dir (or SHORTS_NOTES_DIR) to another folder.`,
	).pipe(
		Effect.flatMap((isFolder) =>
			isFolder
				? Effect.void
				: Effect.fail(
						fail(
							"failed",
							`The notes folder ${dir} isn't a folder.`,
							"Create it, or set notes.dir in config.json (or SHORTS_NOTES_DIR) to a folder that exists.",
						),
					),
		),
	);

export const notesFolderLayer = Layer.succeed(NotesFolder, {
	read: (dir, slug) =>
		checkFolder(dir).pipe(
			Effect.andThen(
				fileStep(() => {
					const file = noteFile(dir, slug);
					return existsSync(file) ? readFileSync(file, "utf8") : undefined;
				}, `Check that the notes in ${dir} can be read.`),
			),
		),
	// Notes apps and sync tools watch this folder: the temporary file is a dot file they skip.
	write: (dir, slug, text) =>
		checkFolder(dir).pipe(
			Effect.andThen(writeFileAtomic(noteFile(dir, slug), text, { hiddenTemp: true })),
		),
});
