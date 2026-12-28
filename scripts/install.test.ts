// Tests for install.sh and uninstall.sh at the repository root. They live here because the
// scripts' test runner (scripts/vitest.config.ts) collects scripts/*.test.ts only.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempFolder } from "./test/git.ts";
import { payFirstRun } from "./test/programs.ts";

const INSTALL = readFileSync(join(import.meta.dirname, "..", "install.sh"), "utf8");
const UNINSTALL = join(import.meta.dirname, "..", "uninstall.sh");
const MARKER = "# added by the shorts-studio installer";

/** A computer as install.sh sees it: its `uname`, its loaders and libraries, its home folder. */
interface Computer {
	readonly os?: "Linux" | "Darwin";
	readonly cpu?: string;
	/** `sysctl.proc_translated`: 1 in a Rosetta shell. */
	readonly translated?: "0" | "1";
	readonly macos?: string;
	/** Files that exist under the system root, such as the C library's loader. */
	readonly files?: ReadonlyArray<string>;
	readonly cpuinfo?: string;
}

const GLIBC_X64 = ["lib64/ld-linux-x86-64.so.2"];
const MUSL_X64 = ["lib/ld-musl-x86_64.so.1", "usr/lib/libstdc++.so.6", "usr/lib/libgcc_s.so.1"];

const executable = (file: string, body: string): void => {
	writeFileSync(file, `#!/bin/sh\n${body}\n`);
	chmodSync(file, 0o755);
};

/** A release folder: one fake binary per asset name, printing `version`, and its checksums.txt. */
const release = (
	version: string,
	assets: ReadonlyArray<string>,
	start: boolean | string = true,
): string => {
	const dir = tempFolder();
	const sums = assets.map((name) => {
		const body =
			typeof start === "string"
				? start
				: start
					? `echo "shorts-studio ${version}"`
					: `echo "cannot run"; exit 1`;
		executable(join(dir, name), body);
		const hash = createHash("sha256")
			.update(readFileSync(join(dir, name)))
			.digest("hex");
		return `${hash}  ${name}`;
	});
	writeFileSync(join(dir, "checksums.txt"), `${sums.join("\n")}\n`);
	return dir;
};

/**
 * Fake `uname`, `sysctl`, `sw_vers` and `curl`, which read what to answer from the `answers` file
 * beside the link they're started through. They're written once for the whole file, so macOS checks
 * each only once (`payFirstRun`).
 */
const makeFakePrograms = (): ReadonlyArray<string> => {
	const dir = tempFolder();
	const answering = (body: string) => `. "\${0%/*}/answers"\n${body}`;
	const programs = {
		uname: answering('case "$1" in -s) echo "$os" ;; -m) echo "$cpu" ;; esac'),
		sysctl: answering('echo "$translated"'),
		sw_vers: answering('echo "$macos"'),
		curl: answering(
			[
				'out="" url=""',
				'while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; -w|--connect-timeout|--retry|--retry-delay) shift ;; -*) ;; *) url=$1 ;; esac; shift; done',
				// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax, for the fake curl
				'if [ -n "${FAKE_CURL_DOWN:-}" ]; then echo "curl: (6) Could not resolve host: github.com" >&2; exit 6; fi',
				'case "$url" in */releases/latest) echo "https://github.com/x/y/releases/tag/$latest_tag"; exit 0 ;; esac',
				// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax, for the fake curl
				'if [ -n "${FAKE_HTTP_STATUS:-}" ]; then printf "%s" "$FAKE_HTTP_STATUS"; exit 0; fi',
				// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax, for the fake curl
				'file="$served/${url##*/}"',
				'if [ -f "$file" ]; then cp "$file" "$out"; printf 200; else printf 404; fi',
			].join("\n"),
		),
	};
	return Object.entries(programs).map(([name, body]) => {
		const file = join(dir, name);
		executable(file, body);
		// Read-only: a test that writes to its machine's link fails, instead of changing every machine.
		chmodSync(file, 0o555);
		// With no `answers` beside it, it stops at its first line.
		payFirstRun(file);
		return file;
	});
};

const fakePrograms = makeFakePrograms();

/**
 * A computer with the fake programs ahead of the system's own on PATH: links in a folder of its
 * own, beside its own answers, so a test can remove or add a program without touching another's.
 * The fake curl answers the `releases/latest` redirect with `latestTag`, and serves other URLs from
 * `served`.
 */
const machine = (computer: Computer, served?: string, latestTag = "v2026.12.9-0") => {
	const root = tempFolder();
	for (const file of computer.files ?? GLIBC_X64) {
		mkdirSync(join(root, file, ".."), { recursive: true });
		writeFileSync(join(root, file), "");
	}
	mkdirSync(join(root, "proc"));
	writeFileSync(
		join(root, "proc", "cpuinfo"),
		computer.cpuinfo ?? "flags : fpu sse4_1 sse4_2 avx2\n",
	);
	const bin = tempFolder();
	for (const program of fakePrograms) symlinkSync(program, join(bin, basename(program)));
	const answers = {
		os: computer.os ?? "Linux",
		cpu: computer.cpu ?? "x86_64",
		translated: computer.translated ?? "0",
		macos: computer.macos ?? "15.2",
		latest_tag: latestTag,
		served: served ?? "/nonexistent",
	};
	writeFileSync(
		join(bin, "answers"),
		Object.entries(answers)
			.map(([name, value]) => `${name}='${value}'\n`)
			.join(""),
	);
	const home = tempFolder();
	return { root, bin, home };
};

type Machine = ReturnType<typeof machine>;

/** The system's own commands, minus `without`, for a PATH where those programs don't exist. */
const toolsWithout = (without: ReadonlyArray<string>): string => {
	const dir = tempFolder();
	// By name, not existsSync: that follows links, and a system folder can hold a broken one.
	const linked = new Set<string>(without);
	for (const folder of ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
		if (!existsSync(folder)) continue;
		for (const name of readdirSync(folder)) {
			if (linked.has(name)) continue;
			linked.add(name);
			symlinkSync(join(folder, name), join(dir, name));
		}
	}
	return dir;
};

/** Pipes install.sh into sh, as `curl … | sh -s -- <flags>` does, with no terminal. */
const install = (
	m: Machine,
	env: Readonly<Record<string, string | undefined>> = {},
	flags: ReadonlyArray<string> = [],
) => {
	const run = spawnSync("sh", ["-s", "--", ...flags], {
		input: INSTALL,
		encoding: "utf8",
		env: {
			PATH: `${m.bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
			HOME: m.home,
			SHELL: "/bin/zsh",
			SHORTS_SYSTEM_ROOT: m.root,
			...env,
		},
	});
	const lines = run.stdout.trim().split("\n");
	return { ...run, last: lines[lines.length - 1] };
};

const installed = (m: Machine) => join(m.home, ".local", "bin", "shorts-studio");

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

			// THEN it reinstalls it
			expect(run.status).toBe(0);
			expect(run.stdout).toContain("Reinstalling shorts-studio v2026.12.9-0");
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
