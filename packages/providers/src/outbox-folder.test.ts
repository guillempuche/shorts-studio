import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { Outbox } from "@shorts-studio/usecases/publishing/ports";
import { outboxContract } from "@shorts-studio/usecases/test/outbox.contract";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { MANIFEST, outboxFolderLayer } from "./outbox-folder.ts";

const outbox = Effect.runSync(
	Effect.gen(function* () {
		return yield* Outbox;
	}).pipe(Effect.provide(outboxFolderLayer)),
);

const newDir = () => {
	const dir = mkdtempSync(join(tmpdir(), "shorts-outbox-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
};

/** Every file under `dir`, relative to it, the manifest left out; none when it isn't there. */
const filesUnder = (dir: string): ReadonlyArray<string> =>
	existsSync(dir)
		? readdirSync(dir, { recursive: true, withFileTypes: true })
				.filter((entry) => entry.isFile() && entry.name !== MANIFEST)
				.map((entry) =>
					join(entry.parentPath, entry.name)
						.slice(dir.length + 1)
						.split(sep)
						.join("/"),
				)
				.sort()
		: [];

outboxContract("a folder on disk", {
	make: async () => {
		const root = newDir();
		const sources = newDir();
		let count = 0;
		return {
			outbox,
			root,
			missingRoot: join(newDir(), "missing"),
			source: (content) => {
				count += 1;
				const file = join(sources, `source-${count}`);
				writeFileSync(file, content);
				return file;
			},
			list: (folder) => filesUnder(join(root, folder)),
			hasFolder: (folder) => existsSync(join(root, folder)),
			read: (folder, name) => {
				const file = join(root, folder, name);
				return existsSync(file) ? readFileSync(file, "utf8") : undefined;
			},
			put: (folder, name, content) => {
				const file = join(root, folder, name);
				mkdirSync(dirname(file), { recursive: true });
				writeFileSync(file, content);
			},
			remove: (folder, name) => rmSync(join(root, folder, name)),
		};
	},
});

describe("a folder on disk, as an outbox", () => {
	it("should keep a hidden manifest beside the copies, and nothing temporary", async () => {
		// GIVEN an empty outbox
		const root = newDir();

		// WHEN a folder is mirrored
		await Effect.runPromise(
			outbox.mirror(root, "review/2026-12-06-walk", [
				{ name: "draft.mp4", hash: "d1", from: { text: "draft" } },
			]),
		);

		// THEN the folder holds the copy and the manifest, which names it with its hash
		const folder = join(root, "review/2026-12-06-walk");
		expect(readdirSync(folder).sort()).toEqual([MANIFEST, "draft.mp4"]);
		expect(JSON.parse(readFileSync(join(folder, MANIFEST), "utf8"))).toEqual({
			files: { "draft.mp4": "d1" },
		});
	});

	// chmod takes no write permission away from root, nor on Windows, which ignores it.
	it.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
		"should fail on a folder it can't write, leaving no file in it",
		async () => {
			// GIVEN a post's folder in the outbox that can't be written
			const root = newDir();
			const folder = join(root, "ready/2026-12-06-walk");
			mkdirSync(folder, { recursive: true });
			chmodSync(folder, 0o555);
			onTestFinished(() => {
				if (existsSync(folder)) chmodSync(folder, 0o755);
			});

			// WHEN a video is mirrored into it
			const error = await Effect.runPromise(
				Effect.flip(
					outbox.mirror(root, "ready/2026-12-06-walk", [
						{ name: "video.mp4", hash: "v1", from: { text: "video" } },
					]),
				),
			);

			// THEN it fails with the folder in its fix, and no file is left in it
			expect(error.code).toBe("failed");
			expect(error.fix).toContain(folder);
			expect(filesUnder(folder)).toEqual([]);
		},
	);

	it("should never remove a file outside its folder that a synced manifest names", async () => {
		// GIVEN a file beside the outbox, and a manifest from another device naming it with ..
		const root = newDir();
		const outside = join(dirname(root), `${basename(root)}-precious.txt`);
		writeFileSync(outside, "the user's");
		onTestFinished(() => rmSync(outside, { force: true }));
		const folder = join(root, "ready/2026-12-06-walk");
		mkdirSync(folder, { recursive: true });
		writeFileSync(
			join(folder, MANIFEST),
			JSON.stringify({ files: { [`../../../${outside.split("/").at(-1)}`]: "h" } }),
		);

		// WHEN the folder is mirrored with nothing
		await Effect.runPromise(outbox.mirror(root, "ready/2026-12-06-walk", []));

		// THEN the file outside is still there
		expect(readFileSync(outside, "utf8")).toBe("the user's");
	});

	it("should leave the manifest alone when nothing changed, so it isn't uploaded again", async () => {
		// GIVEN a folder mirrored once
		const root = newDir();
		const files = [{ name: "draft.mp4", hash: "d1", from: { text: "draft" } }];
		await Effect.runPromise(outbox.mirror(root, "review/2026-12-06-walk", files));
		const manifest = join(root, "review/2026-12-06-walk", MANIFEST);
		const before = statSync(manifest).mtimeMs;
		await new Promise((resolve) => setTimeout(resolve, 20));

		// WHEN it's mirrored again with the same files
		await Effect.runPromise(outbox.mirror(root, "review/2026-12-06-walk", files));

		// THEN the manifest wasn't written
		expect(statSync(manifest).mtimeMs).toBe(before);
	});
});
