// What every outbox must do, as a test suite. The folder on disk and the in-memory fake both run
// it, so the use-case tests' fake can't drift from the real folder.

import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { MirroredFile, Outbox } from "../publishing/ports.ts";

export interface OutboxHarness {
	/** An outbox, an empty folder for it, a path with no folder, and ways to look and meddle. */
	readonly make: () => Promise<{
		readonly outbox: Outbox["Service"];
		readonly root: string;
		readonly missingRoot: string;
		/** A file on disk holding `content`, to copy from. */
		readonly source: (content: string) => string;
		/** Every file in `<root>/<folder>`, by name, temporary ones included; the manifest left out. */
		readonly list: (folder: string) => ReadonlyArray<string>;
		/** Whether `<root>/<folder>` is there, empty or not. */
		readonly hasFolder: (folder: string) => boolean;
		readonly read: (folder: string, name: string) => string | undefined;
		/** Writes a file there that the outbox didn't, or changes one it did, behind its back. */
		readonly put: (folder: string, name: string, content: string) => void;
		/** Removes one copy, as the user would on their phone. */
		readonly remove: (folder: string, name: string) => void;
	}>;
}

const FOLDER = "ready/2026-12-06-walk";

const text = (name: string, content: string): MirroredFile => ({
	name,
	hash: `hash of ${content}`,
	from: { text: content },
});

export const outboxContract = (name: string, harness: OutboxHarness): void => {
	describe(`${name}, as an outbox`, () => {
		it("should write each file whole, copied or as text, into nested names too", async () => {
			// GIVEN an empty outbox and a video on disk
			const { outbox, root, source, list, read } = await harness.make();
			const video = source("video bytes");

			// WHEN a folder is mirrored with a copy, a text and a slide in a subfolder
			await Effect.runPromise(
				outbox.mirror(root, FOLDER, [
					{ name: "video.mp4", hash: "v1", from: { path: video } },
					text("copy.md", "## TikTok\n"),
					text("carousel-tiktok/slide-01.png", "slide"),
				]),
			);

			// THEN each file holds its content, and nothing else is there
			expect(list(FOLDER)).toEqual(["carousel-tiktok/slide-01.png", "copy.md", "video.mp4"]);
			expect(read(FOLDER, "video.mp4")).toBe("video bytes");
			expect(read(FOLDER, "copy.md")).toBe("## TikTok\n");
		});

		it("should not write a file again while its hash is the same, nor read it back", async () => {
			// GIVEN a copy that changed in the outbox since it was written, as a sync may do
			const { outbox, root, put, read } = await harness.make();
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "first")]));
			put(FOLDER, "copy.md", "changed elsewhere");

			// WHEN it's mirrored again with the same hash
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "first")]));

			// THEN it's left as it is
			expect(read(FOLDER, "copy.md")).toBe("changed elsewhere");
		});

		it("should replace a file whose hash changed", async () => {
			// GIVEN a copy written once
			const { outbox, root, read } = await harness.make();
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "first")]));

			// WHEN it's mirrored with new content
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "second")]));

			// THEN the new content is there
			expect(read(FOLDER, "copy.md")).toBe("second");
		});

		it("should write a copy again once someone removed it", async () => {
			// GIVEN a copy the user deleted on their phone
			const { outbox, root, remove, read } = await harness.make();
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "first")]));
			remove(FOLDER, "copy.md");

			// WHEN it's mirrored again
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "first")]));

			// THEN it's back
			expect(read(FOLDER, "copy.md")).toBe("first");
		});

		it("should remove the files it wrote that are no longer wanted, and the folder once empty", async () => {
			// GIVEN a folder of three files the outbox wrote
			const { outbox, root, list, hasFolder } = await harness.make();
			await Effect.runPromise(
				outbox.mirror(root, FOLDER, [
					text("video.mp4", "v"),
					text("copy.md", "c"),
					text("carousel-tiktok/slide-01.png", "s"),
				]),
			);

			// WHEN it's mirrored with one, then with none
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("copy.md", "c")]));
			const left = list(FOLDER);
			await Effect.runPromise(outbox.mirror(root, FOLDER, []));

			// THEN only that one stayed, and then the folder went, its subfolder too
			expect(left).toEqual(["copy.md"]);
			expect(hasFolder(`${FOLDER}/carousel-tiktok`)).toBe(false);
			expect(hasFolder(FOLDER)).toBe(false);
		});

		it("should keep files it didn't write, such as a sync client's conflict copy", async () => {
			// GIVEN a folder the outbox wrote, and a file the user put there
			const { outbox, root, put, list } = await harness.make();
			await Effect.runPromise(outbox.mirror(root, FOLDER, [text("video.mp4", "v")]));
			put(FOLDER, "video (1).mp4", "the user's");

			// WHEN the folder is mirrored with nothing
			await Effect.runPromise(outbox.mirror(root, FOLDER, []));

			// THEN the user's file and its folder stay
			expect(list(FOLDER)).toEqual(["video (1).mp4"]);
		});

		it("should leave no file behind when a copy fails, and still remove the earlier ones later", async () => {
			// GIVEN a copy from a source that isn't there, after one that is
			const { outbox, root, source, list } = await harness.make();
			const files: ReadonlyArray<MirroredFile> = [
				{ name: "copy.md", hash: "c1", from: { path: source("copy") } },
				{ name: "video.mp4", hash: "v1", from: { path: `${source("x")}.gone` } },
			];

			// WHEN the folder is mirrored
			const error = await Effect.runPromise(Effect.flip(outbox.mirror(root, FOLDER, files)));

			// THEN it fails as `failed`, with no video and no temporary file there
			expect(error.code).toBe("failed");
			expect(list(FOLDER)).toEqual(["copy.md"]);
			// AND the copy it did write is still its own, so it goes when no longer wanted
			await Effect.runPromise(outbox.mirror(root, FOLDER, []));
			expect(list(FOLDER)).toEqual([]);
		});

		it("should fail when the outbox folder isn't there, naming it, and make nothing", async () => {
			// GIVEN a path with no folder
			const { outbox, missingRoot } = await harness.make();

			// WHEN a folder is mirrored there
			const error = await Effect.runPromise(
				Effect.flip(outbox.mirror(missingRoot, FOLDER, [text("copy.md", "c")])),
			);

			// THEN it fails as `failed`, naming the folder: a typo never becomes a new folder
			expect(error.code).toBe("failed");
			expect(error.message).toContain(missingRoot);
		});
	});
};
