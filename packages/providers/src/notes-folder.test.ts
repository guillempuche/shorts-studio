import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NotesFolder } from "@shorts-studio/usecases/posts/ports";
import { notesFolderContract } from "@shorts-studio/usecases/test/notes-folder.contract";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { notesFolderLayer } from "./notes-folder.ts";

const notes = Effect.runSync(
	Effect.gen(function* () {
		return yield* NotesFolder;
	}).pipe(Effect.provide(notesFolderLayer)),
);
const newDir = () => mkdtempSync(join(tmpdir(), "shorts-notes-"));

notesFolderContract("<slug>.md files", {
	make: async () => ({ notes, dir: newDir(), missingDir: join(newDir(), "missing") }),
});

describe("<slug>.md files", () => {
	it("should leave only the note in the folder, no temporary file", async () => {
		// GIVEN an empty notes folder
		const dir = newDir();

		// WHEN a note is written
		await Effect.runPromise(notes.write(dir, "2026-12-05-a", "text"));

		// THEN the folder holds the note alone
		expect(readdirSync(dir)).toEqual(["2026-12-05-a.md"]);
	});
});
