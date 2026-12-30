// install.sh and the user's PATH: when it edits a shell's settings file, and what it writes there.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { install, installed, MARKER, machine, release } from "./test/installer.ts";

describe("install.sh", () => {
	describe("PATH", () => {
		const files = () => release("v2026.12.9-0", ["shorts-studio-macos-arm64"]);
		const mac = () => machine({ os: "Darwin", cpu: "arm64" });

		it("should add one marked line to ~/.zprofile on macOS when told to, and not twice", () => {
			// GIVEN a zsh user on macOS who says yes
			const m = mac();
			const env = {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
			};

			// WHEN install.sh runs twice
			install(m, env);
			const run = install(m, env);

			// THEN ~/.zprofile holds the line once, marked for uninstall.sh
			expect(run.status).toBe(0);
			const lines = readFileSync(join(m.home, ".zprofile"), "utf8").split("\n").filter(Boolean);
			expect(lines).toEqual([`export PATH="${join(m.home, ".local", "bin")}:$PATH"  ${MARKER}`]);
		});

		it("should follow ZDOTDIR for zsh", () => {
			// GIVEN a zsh user whose files live in ZDOTDIR
			const m = mac();
			const zdot = join(m.home, ".config", "zsh");
			mkdirSync(zdot, { recursive: true });

			// WHEN install.sh adds the folder
			install(m, {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
				ZDOTDIR: zdot,
			});

			// THEN the line is in ZDOTDIR's .zprofile, not the home folder's
			expect(readFileSync(join(zdot, ".zprofile"), "utf8")).toContain(MARKER);
			expect(existsSync(join(m.home, ".zprofile"))).toBe(false);
		});

		it("should write bash's line to an existing ~/.profile on macOS rather than hide it", () => {
			// GIVEN a bash user on macOS with only ~/.profile
			const m = mac();
			writeFileSync(join(m.home, ".profile"), "export EDITOR=vi");

			// WHEN install.sh adds the folder
			install(m, {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
				SHELL: "/bin/bash",
			});

			// THEN ~/.profile gains the line on its own line, and no ~/.bash_profile appears
			const profile = readFileSync(join(m.home, ".profile"), "utf8");
			expect(profile.startsWith("export EDITOR=vi\nexport PATH=")).toBe(true);
			expect(existsSync(join(m.home, ".bash_profile"))).toBe(false);
		});

		it("should give fish its own conf.d file", () => {
			// GIVEN a fish user
			const m = mac();

			// WHEN install.sh adds the folder
			install(m, {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
				SHELL: "/usr/local/bin/fish",
			});

			// THEN fish's conf.d holds fish_add_path for it
			const conf = readFileSync(
				join(m.home, ".config", "fish", "conf.d", "shorts-studio.fish"),
				"utf8",
			);
			expect(conf).toContain(`fish_add_path ${join(m.home, ".local", "bin")}`);
		});

		it.each([
			["bash", ".bashrc"],
			["zsh", ".zshrc"],
		])("should write %s's line to ~/%s on Linux", (shell, file) => {
			// GIVEN that shell on Linux, saying yes
			const m = machine({});

			// WHEN install.sh adds the folder
			install(m, {
				SHORTS_DOWNLOAD_URL: release("v2026.12.9-0", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
				SHELL: `/bin/${shell}`,
			});

			// THEN that file holds the marked line
			expect(readFileSync(join(m.home, file), "utf8")).toContain(MARKER);
		});

		it("should print the line, not edit a file, for a shell it doesn't know", () => {
			// GIVEN nushell, saying yes
			const m = mac();

			// WHEN install.sh runs
			const run = install(m, {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
				SHELL: "/opt/homebrew/bin/nu",
			});

			// THEN no profile appears, and the line is shown
			expect(run.status).toBe(0);
			expect(readdirSync(m.home).filter((name) => name.startsWith("."))).toEqual([".local"]);
			expect(run.stdout).toContain("put this in your shell's startup file");
		});

		it("should still succeed, printing the line, when the profile can't be written", () => {
			// GIVEN a read-only ~/.zprofile
			const m = mac();
			writeFileSync(join(m.home, ".zprofile"), "# mine\n", { mode: 0o444 });

			// WHEN install.sh tries to add the folder
			const run = install(m, {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				SHORTS_MODIFY_PATH: "yes",
			});

			// THEN the install succeeds, warns, and shows the line to add by hand
			expect(run.status).toBe(0);
			expect(run.stderr).toContain("couldn't write");
			expect(run.stdout).toContain("isn't on your PATH");
		});

		it("should change nothing without a terminal, and print the line to add", () => {
			// GIVEN no terminal and no answer, as when an agent runs it
			const m = mac();

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files(), SHORTS_VERSION: "v2026.12.9-0" });

			// THEN no profile is written, the line is shown, and the next step uses the absolute path
			expect(existsSync(join(m.home, ".zprofile"))).toBe(false);
			expect(run.stdout).toContain(`export PATH="${join(m.home, ".local", "bin")}:$PATH"`);
			expect(run.stdout).toContain(`Next: ${installed(m)} doctor`);
		});

		it("should let --no-modify-path win over SHORTS_MODIFY_PATH=yes", () => {
			// GIVEN the variable says yes and the flag says no
			const m = mac();

			// WHEN install.sh runs
			install(
				m,
				{ SHORTS_DOWNLOAD_URL: files(), SHORTS_VERSION: "v2026.12.9-0", SHORTS_MODIFY_PATH: "yes" },
				["--no-modify-path"],
			);

			// THEN no profile is touched
			expect(existsSync(join(m.home, ".zprofile"))).toBe(false);
		});

		it("should add the folder to a GitHub Actions job's PATH", () => {
			// GIVEN a GitHub Actions step
			const m = mac();
			const githubPath = join(m.home, "github_path");
			writeFileSync(githubPath, "");

			// WHEN install.sh runs there
			install(m, {
				SHORTS_DOWNLOAD_URL: files(),
				SHORTS_VERSION: "v2026.12.9-0",
				GITHUB_PATH: githubPath,
				CI: "true",
			});

			// THEN later steps get the folder
			expect(readFileSync(githubPath, "utf8")).toBe(`${join(m.home, ".local", "bin")}\n`);
		});

		it("should work in a folder whose name has a space, given with a trailing slash", () => {
			// GIVEN an install folder with a space, on PATH without the slash
			const m = mac();
			const dir = join(m.home, "my tools");

			// WHEN install.sh installs there
			const run = install(
				m,
				{
					SHORTS_DOWNLOAD_URL: files(),
					SHORTS_VERSION: "v2026.12.9-0",
					PATH: `${m.bin}:${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
				},
				["--dir", `${dir}/`],
			);

			// THEN it installs there and doesn't ask for PATH
			expect(run.status).toBe(0);
			expect(run.last).toBe(
				`shorts-studio v2026.12.9-0 installed at ${join(dir, "shorts-studio")}`,
			);
			expect(run.stdout).not.toContain("isn't on your PATH");
		});
	});
});
