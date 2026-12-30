// install.sh, at the repository root: which build it takes, and how it downloads and installs it.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempFolder } from "./test/git.ts";
import {
	type Computer,
	executable,
	GLIBC_X64,
	INSTALL,
	install,
	installed,
	MUSL_X64,
	machine,
	release,
	toolsWithout,
} from "./test/installer.ts";

describe("install.sh", () => {
	describe("choosing the build", () => {
		it("should install the glibc build on a glibc Linux and end with the binary's path", () => {
			// GIVEN a glibc x64 Linux and a release with its build
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);
			const m = machine({ files: GLIBC_X64 });

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN it installs that build and its last line names the version and absolute path
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("Linux, x64, glibc");
			expect(run.last).toBe(`shorts-studio v2026.12.9-0 installed at ${installed(m)}`);
		});

		it("should install the musl build on Alpine", () => {
			// GIVEN a musl Linux with its C++ runtime
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64-musl"]);
			const m = machine({ files: MUSL_X64 });

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN it chose the -musl asset
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("for linux-x64-musl");
		});

		it("should pick glibc when a glibc system also has musl's loader", () => {
			// GIVEN both loaders
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);
			const m = machine({ files: [...GLIBC_X64, ...MUSL_X64] });

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN the glibc build is installed
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("for linux-x64…");
		});

		it("should install the Apple Silicon build from a terminal running under Rosetta", () => {
			// GIVEN an Apple Silicon Mac whose shell reports x86_64
			const files = release("v2026.12.9-0", ["shorts-studio-macos-arm64"]);
			const m = machine({ os: "Darwin", cpu: "x86_64", translated: "1" });

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN it installs the arm64 build
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("for macos-arm64");
		});
	});

	describe("refusing before downloading", () => {
		it.each([
			[
				"an Intel Mac",
				{ os: "Darwin", cpu: "x86_64", translated: "0" } as Computer,
				"needs a Mac with Apple Silicon",
			],
			[
				"macOS 12",
				{ os: "Darwin", cpu: "arm64", macos: "12.7" } as Computer,
				"needs macOS 13 or newer",
			],
			["a CPU without SSE4.2", { cpuinfo: "flags : fpu sse4_1\n" } as Computer, "lacks SSE4.2"],
			[
				"Linux without a C library loader",
				{ files: [] } as Computer,
				"neither glibc's nor musl's loader",
			],
			[
				"Alpine without libstdc++",
				{ files: ["lib/ld-musl-x86_64.so.1"] } as Computer,
				"libstdc++ and libgcc",
			],
			["a 32-bit ARM board", { cpu: "armv7l" } as Computer, "this one is armv7l"],
			[
				"32-bit Raspberry Pi OS on a 64-bit kernel",
				{ cpu: "aarch64", files: ["lib/ld-linux-armhf.so.3"] } as Computer,
				"32-bit ARM system on a 64-bit processor",
			],
		])("should refuse %s with exit 1 and say why", (_name, computer, why) => {
			// GIVEN that computer, and a release folder it must never read
			const m = machine(computer);

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: "/nonexistent", SHORTS_VERSION: "v1" });

			// THEN it stops with exit 1, the reason on stderr, before anything is installed
			expect(run.status).toBe(1);
			expect(run.stderr).toContain(why);
			expect(run.stdout).not.toContain("Downloading");
			expect(existsSync(installed(m))).toBe(false);
		});

		it("should exit 6 naming the folder when it can't be written", () => {
			// GIVEN an install folder that can't be written
			const m = machine({});
			const locked = join(m.home, "locked");
			mkdirSync(locked, { mode: 0o500 });

			// WHEN install.sh runs into it
			const run = install(m, { SHORTS_DOWNLOAD_URL: "/nonexistent", SHORTS_VERSION: "v1" }, [
				"--dir",
				locked,
			]);

			// THEN it stops before downloading, naming the folder and how to choose another
			expect(run.status).toBe(6);
			expect(run.stderr).toContain(`Can't write to ${locked}`);
			expect(run.stderr).toContain("--dir");
		});

		it("should exit 2 listing the options on an unknown flag", () => {
			// GIVEN a misspelt flag
			const m = machine({});

			// WHEN install.sh runs with it
			const run = install(m, {}, ["--verison", "v1"]);

			// THEN it's a usage error naming the flags it takes
			expect(run.status).toBe(2);
			expect(run.stderr).toContain("Unknown option: --verison");
			expect(run.stderr).toContain("--no-modify-path");
		});

		it("should exit 2 asking for --dir when HOME isn't set", () => {
			// GIVEN no HOME, as in some sandboxes
			const m = machine({});

			// WHEN install.sh runs without --dir
			const run = install(m, { HOME: undefined });

			// THEN it says how to choose a folder
			expect(run.status).toBe(2);
			expect(run.stderr).toContain("--dir <folder>");
		});
	});

	describe("downloading", () => {
		it("should find the latest release from GitHub's redirect, not its API", () => {
			// GIVEN a release served where the redirect's tag points
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);
			const m = machine({}, files, "v2026.12.9-0");

			// WHEN install.sh runs with no version
			const run = install(m);

			// THEN it installs the tag the redirect named
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("Downloading shorts-studio v2026.12.9-0");
			expect(INSTALL).not.toContain("api.github.com");
		});

		it("should say a build comes with the next release when the latest one lacks it", () => {
			// GIVEN a latest release with no musl build yet
			const files = release("v2026.12.8-1", ["shorts-studio-linux-x64"]);
			const m = machine({ files: MUSL_X64 }, files, "v2026.12.8-1");

			// WHEN install.sh runs on Alpine
			const run = install(m);

			// THEN it exits 3, saying so
			expect(run.status).toBe(3);
			expect(run.stderr).toContain(
				"The latest release (v2026.12.8-1) has no shorts-studio-linux-x64-musl yet.",
			);
		});

		it("should install nothing and exit 4 when the download doesn't match its checksum", () => {
			// GIVEN a binary changed after its checksum was written
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);
			rmSync(join(files, "shorts-studio-linux-x64"));
			writeFileSync(join(files, "shorts-studio-linux-x64"), "tampered");
			const m = machine({});

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN nothing is installed
			expect(run.status).toBe(4);
			expect(run.stderr).toContain("doesn't match its checksum");
			expect(existsSync(installed(m))).toBe(false);
		});

		it("should keep the installed binary and exit 5 when the new one won't start", () => {
			// GIVEN a working version installed, and a new one that fails to start
			const m = machine({});
			const good = release("v2026.12.8-1", ["shorts-studio-linux-x64"]);
			install(m, { SHORTS_DOWNLOAD_URL: good, SHORTS_VERSION: "v2026.12.8-1" });
			const broken = release("v2026.12.9-0", ["shorts-studio-linux-x64"], false);

			// WHEN install.sh installs the new one
			const run = install(m, { SHORTS_DOWNLOAD_URL: broken, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN it exits 5 with the binary's own words, and the working one is still there
			expect(run.status).toBe(5);
			expect(run.stderr).toContain("doesn't start: cannot run");
			expect(readFileSync(installed(m), "utf8")).toContain("v2026.12.8-1");
			expect(readdirSync(join(m.home, ".local", "bin"))).toEqual(["shorts-studio"]);
		});
	});

	describe("versions", () => {
		it("should download nothing when that version is already installed, unless --force", () => {
			// GIVEN the version installed, then its files gone from the release folder
			const m = machine({});
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);
			install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });
			const env = { SHORTS_DOWNLOAD_URL: "/nonexistent", SHORTS_VERSION: "v2026.12.9-0" };

			// WHEN install.sh runs again, then with --force
			const again = install(m, env);
			const forced = install(m, env, ["--force"]);

			// THEN the first says so and succeeds; the forced one tries to download
			expect(again.status).toBe(0);
			expect(again.stdout).toContain("is already installed; nothing to download");
			expect(forced.status).toBe(3);
		});

		it("should say it upgrades, from which version to which", () => {
			// GIVEN an older version installed
			const m = machine({});
			install(m, {
				SHORTS_DOWNLOAD_URL: release("v2026.12.8-1", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.8-1",
			});

			// WHEN a newer one is installed
			const run = install(m, {
				SHORTS_DOWNLOAD_URL: release("v2026.12.10-0", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.10-0",
			});

			// THEN it names both, compared as dates rather than as text
			expect(run.stdout).toContain("Upgrading shorts-studio v2026.12.8-1 → v2026.12.10-0");
		});
	});

	describe("options and output", () => {
		it("should refuse a system other than macOS or Linux, pointing Windows users at install.ps1", () => {
			// GIVEN a FreeBSD machine
			const m = machine({ os: "FreeBSD" as "Linux" });

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: "/nonexistent", SHORTS_VERSION: "v1" });

			// THEN it exits 1, naming the system and install.ps1
			expect(run.status).toBe(1);
			expect(run.stderr).toContain("this computer runs FreeBSD");
			expect(run.stderr).toContain("install.ps1");
		});

		it("should print its usage and exit 0 with --help", () => {
			// GIVEN any machine
			const m = machine({});

			// WHEN install.sh runs with --help
			const run = install(m, {}, ["--help"]);

			// THEN it lists the flags and installs nothing
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("--no-modify-path");
			expect(existsSync(installed(m))).toBe(false);
		});

		it("should exit 2 on a SHORTS_MODIFY_PATH that isn't yes or no", () => {
			// GIVEN a misspelt answer
			const m = machine({});

			// WHEN install.sh runs
			const run = install(m, { SHORTS_MODIFY_PATH: "true" });

			// THEN it's a usage error naming the variable
			expect(run.status).toBe(2);
			expect(run.stderr).toContain("SHORTS_MODIFY_PATH must be yes or no");
		});

		it("should install into a relative --dir as an absolute path", () => {
			// GIVEN a relative folder name
			const m = machine({});
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);

			// WHEN install.sh runs from the home folder with --dir tools
			const run = spawnSync("sh", ["-s", "--", "--dir", "tools"], {
				input: INSTALL,
				encoding: "utf8",
				cwd: m.home,
				env: {
					PATH: `${m.bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
					HOME: m.home,
					SHORTS_SYSTEM_ROOT: m.root,
					SHORTS_DOWNLOAD_URL: files,
					SHORTS_VERSION: "v2026.12.9-0",
				},
			});

			// THEN the binary and the last line use the absolute folder
			expect(run.status).toBe(0);
			expect(run.stdout.trim().split("\n").at(-1)).toBe(
				`shorts-studio v2026.12.9-0 installed at ${join(m.home, "tools", "shorts-studio")}`,
			);
		});

		it("should print no colour codes without a terminal", () => {
			// GIVEN a failing run, whose error would be red on a terminal
			const m = machine({ cpu: "armv7l" });

			// WHEN install.sh runs with its output captured
			const run = install(m);

			// THEN neither stream holds an escape sequence
			expect(run.stdout + run.stderr).not.toContain("\u001b[");
		});
	});

	describe("download failures", () => {
		it("should exit 3 when the latest release can't be found", () => {
			// GIVEN no network
			const m = machine({});

			// WHEN install.sh looks for the latest release
			const run = install(m, { FAKE_CURL_DOWN: "1" });

			// THEN it says so and how to name a version instead
			expect(run.status).toBe(3);
			expect(run.stderr).toContain("Couldn't find the latest release on GitHub.");
			expect(run.stderr).toContain("--version");
		});

		it("should exit 3 with the HTTP status and a proxy hint when GitHub answers an error", () => {
			// GIVEN GitHub answering 503, behind the proxy the shell names
			const m = machine({}, tempFolder(), "v2026.12.9-0");

			// WHEN install.sh downloads
			const run = install(m, { FAKE_HTTP_STATUS: "503", HTTPS_PROXY: "http://proxy:3128" });

			// THEN the message names the status and the proxy variable
			expect(run.status).toBe(3);
			expect(run.stderr).toContain("(HTTP 503)");
			expect(run.stderr).toContain("the proxy in HTTPS_PROXY");
		});

		it("should exit 3 naming the releases page when the version asked for doesn't exist", () => {
			// GIVEN a version GitHub doesn't have
			const m = machine({}, tempFolder());

			// WHEN install.sh asks for it
			const run = install(m, {}, ["--version", "v1999.1.1-0"]);

			// THEN it says there's no such file and where the releases are
			expect(run.status).toBe(3);
			expect(run.stderr).toContain("There's no shorts-studio-linux-x64 for v1999.1.1-0.");
			expect(run.stderr).toContain("/releases");
		});

		it("should exit 4 when checksums.txt has no line for the build", () => {
			// GIVEN a release whose checksums.txt lacks this build
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"]);
			writeFileSync(join(files, "checksums.txt"), "abc  shorts-studio-linux-arm64\n");
			const m = machine({});

			// WHEN install.sh runs
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN nothing is installed
			expect(run.status).toBe(4);
			expect(run.stderr).toContain("checksums.txt has no entry for shorts-studio-linux-x64.");
			expect(existsSync(installed(m))).toBe(false);
		});

		it("should exit 1 when neither curl nor wget is installed", () => {
			// GIVEN a system without curl or wget
			const m = machine({});
			rmSync(join(m.bin, "curl"));
			const path = toolsWithout(["curl", "wget", "uname"]);

			// WHEN install.sh runs
			const run = install(m, { PATH: `${m.bin}:${path}` });

			// THEN it names both and how to get one
			expect(run.status).toBe(1);
			expect(run.stderr).toContain("needs curl or wget");
		});

		it("should download with wget when curl is missing, and name a network error plainly", () => {
			// GIVEN wget only, and a wget that fails quietly as `wget -q` does
			const m = machine({});
			const path = toolsWithout(["curl", "wget", "uname"]);
			executable(join(m.bin, "wget"), "exit 4");
			rmSync(join(m.bin, "curl"));

			// WHEN install.sh runs with a version named
			const run = install(m, { PATH: `${m.bin}:${path}`, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN it reports the failure with a reason, not empty brackets
			expect(run.status).toBe(3);
			expect(run.stderr).toContain("(a network error)");
		});

		it("should say the processor lacks SSE4.2 when the binary dies of an illegal instruction", () => {
			// GIVEN a build that crashes with SIGILL, as on a processor without SSE4.2
			const files = release("v2026.12.9-0", ["shorts-studio-linux-x64"], "kill -ILL $$");
			const m = machine({});

			// WHEN install.sh checks that it starts
			const run = install(m, { SHORTS_DOWNLOAD_URL: files, SHORTS_VERSION: "v2026.12.9-0" });

			// THEN it exits 5 naming SSE4.2, and installs nothing
			expect(run.status).toBe(5);
			expect(run.stderr).toContain("it needs SSE4.2");
			expect(existsSync(installed(m))).toBe(false);
		});
	});

	describe("versions, continued", () => {
		it("should say it downgrades when the version asked for is older", () => {
			// GIVEN a newer version installed
			const m = machine({});
			install(m, {
				SHORTS_DOWNLOAD_URL: release("v2026.12.10-0", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.10-0",
			});

			// WHEN an older one is installed
			const run = install(m, {
				SHORTS_DOWNLOAD_URL: release("v2026.12.9-0", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.9-0",
			});

			// THEN it says so
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("Downgrading shorts-studio v2026.12.10-0 → v2026.12.9-0");
		});

		it("should reinstall the same version with --force", () => {
			// GIVEN that version installed
			const m = machine({});
			const env = {
				SHORTS_DOWNLOAD_URL: release("v2026.12.9-0", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.9-0",
			};
			install(m, env);

			// WHEN install.sh runs again with --force
			const run = install(m, env, ["--force"]);

			// THEN it reinstalls it, leaving nothing else in the folder
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("Reinstalling shorts-studio v2026.12.9-0");
			expect(readdirSync(join(m.home, ".local", "bin"))).toEqual(["shorts-studio"]);
		});

		it("should warn when another shorts-studio comes earlier on PATH", () => {
			// GIVEN an older shorts-studio in a folder ahead of the install folder on PATH
			const m = machine({});
			const other = tempFolder();
			executable(join(other, "shorts-studio"), 'echo "shorts-studio v0"');
			const dir = join(m.home, ".local", "bin");

			// WHEN install.sh installs
			const run = install(m, {
				SHORTS_DOWNLOAD_URL: release("v2026.12.9-0", ["shorts-studio-linux-x64"]),
				SHORTS_VERSION: "v2026.12.9-0",
				PATH: `${m.bin}:${other}:${dir}:/usr/bin:/bin:/usr/sbin:/sbin`,
			});

			// THEN it names the one this shell will still run
			expect(run.status).toBe(0);
			expect(run.stderr).toContain(`this shell still runs ${join(other, "shorts-studio")}`);
		});
	});
});
