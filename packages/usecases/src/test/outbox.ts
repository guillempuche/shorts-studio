// An in-memory outbox: folders that exist, the files in each with their content, and the names
// the outbox wrote there (its manifest). A file to copy is read from disk, so a test's missing
// source fails as the real folder's does.

import { existsSync, readFileSync } from "node:fs";
import { fail } from "@shorts-studio/domain/errors";
import { Effect } from "effect";
import type { MirroredFile, Outbox } from "../publishing/ports.ts";

export type FakeOutbox = Outbox["Service"] & {
	/** Makes `root` exist, as a folder the user created. */
	readonly addRoot: (root: string) => void;
	/** The files in `<root>/<folder>` and their content; empty when the folder isn't there. */
	readonly filesIn: (root: string, folder: string) => ReadonlyMap<string, string>;
	/** Whether `<root>/<folder>` is there: in memory, a folder is there while a file is in it. */
	readonly hasFolder: (root: string, folder: string) => boolean;
	/** Writes a file there behind the outbox's back, as the user or a sync client would. */
	readonly put: (root: string, folder: string, name: string, content: string) => void;
	/** Removes one copy, as the user would on their phone. */
	readonly deleteCopy: (root: string, folder: string, name: string) => void;
};

export const fakeOutbox = (): FakeOutbox => {
	const roots = new Set<string>();
	const folders = new Map<string, Map<string, string>>();
	const manifests = new Map<string, Map<string, string>>();
	const keyOf = (root: string, folder: string) => `${root}/${folder}`;
	const folderAt = (key: string) => {
		const files = folders.get(key) ?? new Map<string, string>();
		folders.set(key, files);
		return files;
	};
	const contentOf = (from: MirroredFile["from"]) =>
		"text" in from
			? Effect.succeed(from.text)
			: existsSync(from.path)
				? Effect.succeed(readFileSync(from.path, "utf8"))
				: Effect.fail(
						fail(
							"failed",
							`ENOENT: no such file, copyfile '${from.path}'`,
							"Check that the folder can be written, and that the disk isn't full.",
						),
					);

	const mirror: Outbox["Service"]["mirror"] = (root, folder, files) =>
		Effect.gen(function* () {
			if (!roots.has(root)) {
				return yield* fail(
					"failed",
					`The outbox folder ${root} isn't a folder.`,
					"Create it, or set outbox.dir in config.json (or SHORTS_OUTBOX_DIR) to a folder that exists.",
				);
			}
			const key = keyOf(root, folder);
			const written = manifests.get(key) ?? new Map<string, string>();
			manifests.set(key, written);
			const onDisk = folderAt(key);
			const wanted = new Set(files.map((file) => file.name));
			for (const name of [...written.keys()].filter((name) => !wanted.has(name))) {
				onDisk.delete(name);
				written.delete(name);
			}
			for (const file of files) {
				if (written.get(file.name) === file.hash && onDisk.has(file.name)) continue;
				onDisk.set(file.name, yield* contentOf(file.from));
				written.set(file.name, file.hash);
			}
		}).pipe(
			Effect.ensuring(
				Effect.sync(() => {
					const key = keyOf(root, folder);
					if (folders.get(key)?.size === 0) folders.delete(key);
				}),
			),
		);

	return {
		mirror,
		addRoot: (root) => {
			roots.add(root);
		},
		filesIn: (root, folder) => new Map(folders.get(keyOf(root, folder)) ?? []),
		hasFolder: (root, folder) => {
			const inside = `${keyOf(root, folder)}/`;
			return [...folders].some(([key, files]) =>
				[...files.keys()].some((name) => `${key}/${name}`.startsWith(inside)),
			);
		},
		put: (root, folder, name, content) => {
			folderAt(keyOf(root, folder)).set(name, content);
		},
		deleteCopy: (root, folder, name) => {
			folders.get(keyOf(root, folder))?.delete(name);
		},
	};
};

/** The outbox every test's ports use unless one is given: no test sets an outbox folder there. */
export const sharedOutbox = fakeOutbox();
