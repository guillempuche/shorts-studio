// The outbox as files: `<root>/<folder>/<name>`, written through Effect's FileSystem. Each folder
// keeps a hidden manifest of the files it wrote and their hashes. Comparing with it, never with
// the copy, keeps a synced copy that lives only in the cloud from being downloaded again; and
// only files it lists are ever replaced or removed, so the user's own files, or a sync client's
// conflict copies, stay.

import { rmdir } from "node:fs/promises";
import { dirname, join, posix, win32 } from "node:path";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { hiddenTempOf } from "@shorts-studio/usecases/files";
import { type MirroredFile, Outbox } from "@shorts-studio/usecases/publishing/ports";
import { Effect, FileSystem, Layer, Schema } from "effect";

export const MANIFEST = ".shorts-outbox.json";

/** What a folder's manifest holds: each file the outbox wrote there, by name, with its hash. */
const Manifest = Schema.Struct({ files: Schema.Record(Schema.String, Schema.String) });
const ManifestJson = Schema.fromJsonString(Manifest);

/**
 * A relative name that stays inside its folder: no `..`, nothing absolute, nothing to normalize.
 * Names use `/` on every OS, since a manifest may come from another machine; a `\\` or a drive
 * letter could step out of the folder on Windows, so they're refused.
 */
const staysInside = (name: string): boolean =>
	name !== "" &&
	!/[\\:]/.test(name) &&
	!posix.isAbsolute(name) &&
	!win32.isAbsolute(name) &&
	posix.normalize(name) === name &&
	!name.split("/").includes("..");

const makeOutbox = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;

	const failedIn = (dir: string) => (error: { readonly message: string }) =>
		fail(
			"failed",
			error.message,
			`Check that ${dir} can be written, and that the disk isn't full.`,
		);

	const isFolder = (path: string) =>
		fs.stat(path).pipe(
			Effect.map((info) => info.type === "Directory"),
			Effect.orElseSucceed(() => false),
		);

	/**
	 * The files the outbox wrote in `dir`. A missing or damaged manifest lists none: nothing is
	 * removed. The manifest is synced, so another device may have written it: a name that would
	 * reach outside `dir` is never trusted.
	 */
	const readManifest = (dir: string) =>
		fs.readFileString(join(dir, MANIFEST)).pipe(
			Effect.flatMap(Schema.decodeUnknownEffect(ManifestJson)),
			Effect.map(
				({ files }): Record<string, string> =>
					Object.fromEntries(Object.entries(files).filter(([name]) => staysInside(name))),
			),
			Effect.orElseSucceed((): Record<string, string> => ({})),
		);

	/** Writes `from` (a file to copy, or text) to a dot-file beside `target`, then renames it into place. */
	const writeWhole = (target: string, from: MirroredFile["from"]) => {
		const temp = hiddenTempOf(target);
		const write =
			"path" in from ? fs.copyFile(from.path, temp) : fs.writeFileString(temp, from.text);
		return fs.makeDirectory(dirname(target), { recursive: true }).pipe(
			Effect.andThen(write),
			Effect.andThen(fs.rename(temp, target)),
			// Also on interruption: a copy stopped half-way is never left for a sync client.
			Effect.ensuring(fs.remove(temp, { force: true }).pipe(Effect.ignore)),
		);
	};

	/**
	 * Removes `path` when it's an empty folder; anything else there keeps it. FileSystem has no
	 * rmdir (its `remove` is `rm`, which takes a folder only with everything in it), and rmdir is
	 * the one call that can't delete a file a sync client puts there meanwhile.
	 */
	const removeIfEmpty = (path: string) => Effect.tryPromise(() => rmdir(path)).pipe(Effect.ignore);

	/** Read when it runs, not when it's built: `files` changes as the mirror goes. */
	const saveManifest = (dir: string, files: Record<string, string>) =>
		Effect.suspend(() =>
			Object.keys(files).length === 0
				? fs.remove(join(dir, MANIFEST), { force: true })
				: Schema.encodeEffect(ManifestJson)({ files }).pipe(
						// A record of strings always encodes.
						Effect.orDie,
						Effect.flatMap((text) => writeWhole(join(dir, MANIFEST), { text })),
					),
		);

	const mirror = Effect.fn("Outbox.mirror")(function* (
		root: string,
		folder: string,
		files: ReadonlyArray<MirroredFile>,
	) {
		if (!(yield* isFolder(root))) {
			return yield* fail(
				"failed",
				`The outbox folder ${root} isn't a folder shorts-studio may read.`,
				`Create it, check that shorts-studio may read ${root}, or set outbox.dir in config.json (or SHORTS_OUTBOX_DIR) to another folder.`,
			);
		}
		const dir = join(root, folder);
		const written = yield* readManifest(dir);
		const wanted = new Map(files.map((file) => [file.name, file]));
		const stale = Object.keys(written).filter((name) => !wanted.has(name));
		if (files.length === 0 && stale.length === 0) return;

		let changed = false;
		// Whatever happens below, the manifest lists what's on disk, so a later run removes it.
		yield* Effect.gen(function* () {
			// Stale files go first: a full disk then has their room for the new ones.
			for (const name of stale) {
				yield* fs.remove(join(dir, name), { force: true });
				delete written[name];
				changed = true;
				if (name.includes("/")) yield* removeIfEmpty(dirname(join(dir, name)));
			}
			for (const file of files) {
				const target = join(dir, file.name);
				if (written[file.name] === file.hash && (yield* fs.exists(target))) continue;
				yield* writeWhole(target, file.from);
				written[file.name] = file.hash;
				changed = true;
			}
		}).pipe(
			// Whatever happened, the manifest is saved; a save that fails is the mirror's failure, so
			// the command warns, rather than leaving copies no later run knows to remove.
			Effect.onExit(() =>
				Effect.suspend(() => (changed ? saveManifest(dir, written) : Effect.void)).pipe(
					Effect.andThen(removeIfEmpty(dir)),
				),
			),
			Effect.mapError(failedIn(dir)),
		);
	});

	return Outbox.of({
		mirror: (root, folder, files): Effect.Effect<void, ShortsError> => mirror(root, folder, files),
	});
});

export const outboxFolderLayer = Layer.effect(Outbox, makeOutbox).pipe(
	Layer.provide(NodeFileSystem.layer),
);
