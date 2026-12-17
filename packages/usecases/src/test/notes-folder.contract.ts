// What every notes folder must do, as a test suite. The file-backed layer and the in-memory fake
// both run it, so the use-case tests' fake can't drift from the real folder.

import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { NotesFolder } from "../posts/ports.ts";

export interface NotesFolderHarness {
	/** A folder, an empty notes folder in it, and a path where no folder exists. */
	readonly make: () => Promise<{
		readonly notes: NotesFolder["Service"];
		readonly dir: string;
		readonly missingDir: string;
	}>;
}

export const notesFolderContract = (name: string, harness: NotesFolderHarness): void => {
	describe(`${name}, as a notes folder`, () => {
		it("should have no note before one is written", async () => {
			// GIVEN an empty notes folder
			const { notes, dir } = await harness.make();

			// WHEN a post's note is read
			const text = await Effect.runPromise(notes.read(dir, "2026-12-05-a"));

			// THEN there is none
			expect(text).toBeUndefined();
		});

		it("should read back a note as it was written, and the last write wins", async () => {
			// GIVEN a notes folder with a note written twice
			const { notes, dir } = await harness.make();
			await Effect.runPromise(notes.write(dir, "2026-12-05-a", "first\n"));
			await Effect.runPromise(notes.write(dir, "2026-12-05-a", "second ✓\n"));

			// WHEN it's read
			const text = await Effect.runPromise(notes.read(dir, "2026-12-05-a"));

			// THEN it's the second text, byte for byte
			expect(text).toBe("second ✓\n");
		});

		it("should keep each post's note apart", async () => {
			// GIVEN notes for two posts
			const { notes, dir } = await harness.make();
			await Effect.runPromise(notes.write(dir, "2026-12-05-a", "a"));
			await Effect.runPromise(notes.write(dir, "2026-12-05-b", "b"));

			// WHEN each is read
			// THEN each has its own text
			expect(await Effect.runPromise(notes.read(dir, "2026-12-05-a"))).toBe("a");
			expect(await Effect.runPromise(notes.read(dir, "2026-12-05-b"))).toBe("b");
		});

		it("should fail when the folder doesn't exist, naming it", async () => {
			// GIVEN a path with no folder
			const { notes, missingDir } = await harness.make();

			// WHEN a note is read there
			const error = await Effect.runPromise(Effect.flip(notes.read(missingDir, "2026-12-05-a")));

			// THEN it fails as `failed`, naming the folder
			expect(error.code).toBe("failed");
			expect(error.message).toContain(missingDir);
		});
	});
};
