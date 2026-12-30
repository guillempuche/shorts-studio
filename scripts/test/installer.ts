// Fake computers and releases for the tests of install.sh and uninstall.sh, at the repository root.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { tempFolder } from "./git.ts";
import { placeProgram } from "./programs.ts";

export const INSTALL = readFileSync(join(import.meta.dirname, "..", "..", "install.sh"), "utf8");
export const UNINSTALL = join(import.meta.dirname, "..", "..", "uninstall.sh");
export const MARKER = "# added by the shorts-studio installer";

/** A computer as install.sh sees it: its `uname`, its loaders and libraries, its home folder. */
export interface Computer {
	readonly os?: "Linux" | "Darwin";
	readonly cpu?: string;
	/** `sysctl.proc_translated`: 1 in a Rosetta shell. */
	readonly translated?: "0" | "1";
	readonly macos?: string;
	/** Files that exist under the system root, such as the C library's loader. */
	readonly files?: ReadonlyArray<string>;
	readonly cpuinfo?: string;
}

export const GLIBC_X64 = ["lib64/ld-linux-x86-64.so.2"];
export const MUSL_X64 = [
	"lib/ld-musl-x86_64.so.1",
	"usr/lib/libstdc++.so.6",
	"usr/lib/libgcc_s.so.1",
];

/** Puts a shell script at `file`; to change it, call this again (`placeProgram`). */
export const executable = (file: string, body: string): void =>
	placeProgram(file, `#!/bin/sh\n${body}\n`);

/** A release folder: one fake binary per asset name, printing `version`, and its checksums.txt. */
export const release = (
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
 * Links instead of copying. It makes a real copy when the same program is already installed there:
 * renaming one link of a file over another does nothing, so a reinstall would leave both. Also when
 * the two are on different disks, as `placeProgram` does.
 */
const LINKING_CP = [
	// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax, for the fake cp
	'[ "$1" -ef "${2%/*}/shorts-studio" ] || { ln -f "$1" "$2" 2>/dev/null && exit 0; }',
	'exec /bin/cp "$1" "$2"',
].join("\n");

/**
 * Fake `uname`, `sysctl`, `sw_vers` and `curl`, which read what to answer from the `answers` file
 * beside the link they're started through. On macOS also a `cp` that links, so the program install.sh
 * downloads and starts is still the one macOS has checked. Elsewhere nothing checks a new program,
 * and the system's own `cp` runs.
 */
const makeFakePrograms = (): ReadonlyArray<string> => {
	const dir = tempFolder();
	const answering = (body: string) => `. "\${0%/*}/answers"\n${body}`;
	const fakes = {
		...(process.platform === "darwin" ? { cp: LINKING_CP } : {}),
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
	return Object.entries(fakes).map(([name, body]) => {
		const file = join(dir, name);
		executable(file, body);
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
export const machine = (computer: Computer, served?: string, latestTag = "v2026.12.9-0") => {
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

export type Machine = ReturnType<typeof machine>;

/** The system's own commands, minus `without`, for a PATH where those programs don't exist. */
export const toolsWithout = (without: ReadonlyArray<string>): string => {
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
export const install = (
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

export const installed = (m: Machine) => join(m.home, ".local", "bin", "shorts-studio");
