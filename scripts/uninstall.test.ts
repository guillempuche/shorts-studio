// uninstall.sh, at the repository root.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempFolder } from "./test/git.ts";
import { executable, MARKER, UNINSTALL } from "./test/installer.ts";

describe("uninstall.sh", () => {
	const uninstall = (home: string, flags: ReadonlyArray<string> = [], env = {}) =>
		spawnSync("sh", [UNINSTALL, ...flags], {
			encoding: "utf8",
			env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: home, ...env },
		});

	/** An installed shorts-studio: the binary, a marked line in ~/.zprofile, a cache and a library. */
	const setUp = () => {
		const home = tempFolder();
		mkdirSync(join(home, ".local", "bin"), { recursive: true });
		executable(join(home, ".local", "bin", "shorts-studio"), "exit 1");
		writeFileSync(join(home, ".zprofile"), `export EDITOR=vi\nexport PATH="x:$PATH"  ${MARKER}\n`);
		mkdirSync(join(home, "shorts-studio", "posts", "mine", "2026-12-09-demo"), { recursive: true });
		const cache =
			process.platform === "darwin"
				? join(home, "Library", "Caches", "shorts-studio")
				: join(home, ".cache", "shorts-studio");
		mkdirSync(cache, { recursive: true });
		return { home, cache };
	};

	it("should remove the binary, the marked line and the cache, and keep the data without a terminal", () => {
		// GIVEN an installed shorts-studio with posts
		const { home, cache } = setUp();

		// WHEN uninstall.sh runs with no terminal
		const run = uninstall(home);

		// THEN the program, its line and its cache are gone; the library and other lines stay
		expect(run.status).toBe(0);
		expect(existsSync(join(home, ".local", "bin", "shorts-studio"))).toBe(false);
		expect(readFileSync(join(home, ".zprofile"), "utf8")).toBe("export EDITOR=vi\n");
		expect(existsSync(cache)).toBe(false);
		expect(existsSync(join(home, "shorts-studio", "posts", "mine", "2026-12-09-demo"))).toBe(true);
		expect(run.stdout).toContain("Kept your posts and settings in:");
	});

	it("should leave every other byte of a profile as it was", () => {
		// GIVEN a profile with blank lines at its end and no final newline, then the installer's line
		const home = tempFolder();
		const original = "export EDITOR=vi\n\n\nalias ll='ls -l'";
		writeFileSync(join(home, ".zshrc"), `${original}\nexport PATH="x:$PATH"  ${MARKER}\n`);

		// WHEN uninstall.sh removes the line
		uninstall(home);

		// THEN the rest is byte for byte what it was, with the newline the line brought
		expect(readFileSync(join(home, ".zshrc"), "utf8")).toBe(`${original}\n`);
	});

	it("should refuse --purge without a terminal, removing nothing", () => {
		// GIVEN an installed shorts-studio
		const { home } = setUp();

		// WHEN an agent asks to delete the data
		const run = uninstall(home, ["--purge"]);

		// THEN it exits 2, saying the decision is the user's, and the binary is still there
		expect(run.status).toBe(2);
		expect(run.stderr).toContain("is your decision");
		expect(existsSync(join(home, ".local", "bin", "shorts-studio"))).toBe(true);
	});

	it("should never offer to delete a posts folder the user chose", () => {
		// GIVEN posts in a folder the user named, not called shorts-studio
		const { home } = setUp();
		const videos = join(home, "Videos");
		mkdirSync(join(videos, "mine"), { recursive: true });

		// WHEN uninstall.sh runs
		const run = uninstall(home, [], { SHORTS_POSTS_DIR: videos });

		// THEN it lists that folder as the user's to handle, and it stays
		expect(run.stdout).toContain("Kept folders you chose yourself");
		expect(run.stdout).toContain(videos);
		expect(existsSync(videos)).toBe(true);
	});

	it("should find the folders the installed binary reports, and keep them without a terminal", () => {
		// GIVEN a binary whose settings put the data in a folder of the user's own
		const home = tempFolder();
		const data = join(home, "work", "shorts-studio");
		mkdirSync(join(data, "posts"), { recursive: true });
		mkdirSync(join(home, ".local", "bin"), { recursive: true });
		const json = `{"ok":true,"result":{"paths":{"data":"${data}","posts":"${join(data, "posts")}","cache":"${join(home, "cache-x", "shorts-studio")}"}}}`;
		executable(join(home, ".local", "bin", "shorts-studio"), `echo '${json}'`);

		// WHEN uninstall.sh runs
		const run = uninstall(home);

		// THEN it lists that folder as kept, without a separate line for its posts
		expect(run.stdout).toContain(`Kept your posts and settings in:\n  ${data}\n`);
		expect(existsSync(data)).toBe(true);
	});

	it("should also list the data folder older releases used", () => {
		// GIVEN data left in the old Linux default
		const home = tempFolder();
		const old = join(home, ".local", "share", "shorts-studio");
		mkdirSync(old, { recursive: true });

		// WHEN uninstall.sh runs
		const run = uninstall(home, [], { XDG_DATA_HOME: "" });

		// THEN that folder is listed and kept
		expect(run.stdout).toContain(old);
		expect(existsSync(old)).toBe(true);
	});

	it("should never treat the home folder as shorts-studio's data", () => {
		// GIVEN SHORTS_DATA_DIR set to the home folder itself
		const home = tempFolder();

		// WHEN uninstall.sh runs
		const run = uninstall(home, [], { SHORTS_DATA_DIR: home });

		// THEN the home folder is only listed for the user to handle, never offered for deletion
		expect(run.stdout).toContain("Kept folders you chose yourself");
		expect(run.stdout).not.toContain("Kept your posts and settings in");
		expect(existsSync(home)).toBe(true);
	});

	it("should keep a cache folder the user chose", () => {
		// GIVEN SHORTS_CACHE_DIR naming a folder not called shorts-studio
		const home = tempFolder();
		const cache = join(home, "my-cache");
		mkdirSync(cache);

		// WHEN uninstall.sh runs
		const run = uninstall(home, [], { SHORTS_CACHE_DIR: cache });

		// THEN it stays, and the message says so
		expect(existsSync(cache)).toBe(true);
		expect(run.stdout).toContain(`Kept the cache folder you chose, ${cache}`);
	});

	it("should remove the fish file the installer wrote", () => {
		// GIVEN the installer's fish conf.d file
		const home = tempFolder();
		const fish = join(home, ".config", "fish", "conf.d", "shorts-studio.fish");
		mkdirSync(join(fish, ".."), { recursive: true });
		writeFileSync(fish, `${MARKER}\nfish_add_path /x\n`);

		// WHEN uninstall.sh runs
		uninstall(home);

		// THEN it's gone
		expect(existsSync(fish)).toBe(false);
	});

	it.each([
		[["--wipe"], {}, "Unknown option: --wipe"],
		[[], { SHORTS_UNINSTALL_DATA: "delete" }, "SHORTS_UNINSTALL_DATA can only be keep"],
		[[], { HOME: "" }, "HOME isn't set"],
	])("should exit 2 on bad options: %j %j", (flags, env, message) => {
		// GIVEN an option it can't take
		const home = tempFolder();

		// WHEN uninstall.sh runs with it
		const run = uninstall(home, flags, env);

		// THEN it's a usage error saying what's wrong
		expect(run.status).toBe(2);
		expect(run.stderr).toContain(message);
	});

	it("should exit 0 when nothing is installed", () => {
		// GIVEN an empty home folder
		const home = tempFolder();

		// WHEN uninstall.sh runs
		const run = uninstall(home);

		// THEN it says so and succeeds
		expect(run.status).toBe(0);
		expect(run.stdout).toContain("No shorts-studio at");
		expect(run.stdout).toContain("No posts or settings found.");
	});
});
