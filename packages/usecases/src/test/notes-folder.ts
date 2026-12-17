// An in-memory notes folder: one map of notes per folder, and a set of folders that exist.
// Use-case tests share one by default (`sharedNotes`), keyed by each test's own temporary folder.

import { fail } from "@shorts-studio/domain/errors";
import { Effect } from "effect";
import type { NotesFolder } from "../posts/ports.ts";

export type FakeNotesFolder = NotesFolder["Service"] & {
	/** Each folder's notes, by slug. A folder is there once a test adds it. */
	readonly folders: Map<string, Map<string, string>>;
	/** Makes `dir` exist, optionally holding `notes` by slug. */
	readonly addFolder: (dir: string, notes?: Readonly<Record<string, string>>) => void;
	/** How many times a note was written, across every folder. */
	readonly writes: () => number;
};

export const fakeNotesFolder = (): FakeNotesFolder => {
	const folders = new Map<string, Map<string, string>>();
	let writes = 0;
	const folderAt = (dir: string) => {
		const folder = folders.get(dir);
		return folder === undefined
			? Effect.fail(
					fail(
						"failed",
						`${dir} isn't a folder.`,
						"Create it, or set notes.dir to a folder that exists.",
					),
				)
			: Effect.succeed(folder);
	};
	return {
		folders,
		addFolder: (dir, notes = {}) => {
			folders.set(dir, new Map(Object.entries(notes)));
		},
		writes: () => writes,
		read: (dir, slug) => Effect.map(folderAt(dir), (folder) => folder.get(slug)),
		write: (dir, slug, text) =>
			Effect.map(folderAt(dir), (folder) => {
				writes += 1;
				folder.set(slug, text);
			}),
	};
};

/** The notes folder every test's ports use unless one is given: folders never repeat. */
export const sharedNotes = fakeNotesFolder();
