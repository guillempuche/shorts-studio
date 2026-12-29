// A release-it plugin (.release-it.json): keep-a-changelog, plus the entries each change left in a
// file of its own (changelog/README.md). They go under [Unreleased] in memory as soon as the plugin
// has read CHANGELOG.md, so the notes it shows, in a dry run too, and the section it writes hold them.

import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import KeepAChangelog from "@release-it/keep-a-changelog";
import {
	addToUnreleased,
	changelogFiles,
	misfiledLines,
	readEntryFile,
} from "./check-changelog.ts";

export default class ReleaseChangelog extends KeepAChangelog {
	/** The entry files this release publishes, as full paths. */
	#published: Array<string> = [];

	override async init() {
		await super.init();
		const root = dirname(this.changelogPath);
		// Tracked files only: if the release fails, release-it restores those, and an untracked one
		// would be gone.
		const files = changelogFiles(root);
		const entries = files.flatMap((path) => readEntryFile(root, path, this.changelogContent));
		this.changelogContent = addToUnreleased(this.changelogContent, entries);
		this.#published = files.map((path) => join(root, path));
	}

	// release-it asks for the notes before it changes anything, on a dry run too.
	override getChangelog(latestVersion: string) {
		if (this.config.isIncrement) this.#refuseMisfiled(latestVersion);
		return super.getChangelog(latestVersion);
	}

	override beforeRelease() {
		super.beforeRelease();
		// In these runs the plugin leaves CHANGELOG.md alone, so deleting the files would lose entries.
		if (this.config.isDryRun || !this.config.isIncrement) return;
		for (const file of this.#published) rmSync(file);
	}

	/** Stops when a released section holds text that the last release's tag doesn't have there. */
	#refuseMisfiled(latestVersion: string) {
		const atLastRelease = execFileSync("git", ["show", `v${latestVersion}:CHANGELOG.md`], {
			cwd: dirname(this.changelogPath),
			encoding: "utf8",
		});
		const misfiled = misfiledLines(this.changelogContent, atLastRelease);
		if (misfiled.length === 0) return;
		throw new Error(
			`CHANGELOG.md has text in a released section that v${latestVersion} doesn't have there, so no release notes would hold it. Move new entries to a file, changelog/<change>.md, and undo edits to old ones:\n  ${misfiled.join("\n  ")}`,
		);
	}
}
