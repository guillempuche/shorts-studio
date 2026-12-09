import { describe, expect, it } from "vitest";
import type { RunResult } from "./process.ts";
import {
	findOnPath,
	isDebianLike,
	pathExtOf,
	searchPathOf,
	toolSources,
	withToolPaths,
} from "./tools.ts";

const existing =
	(...paths: ReadonlyArray<string>) =>
	(path: string): boolean =>
		paths.includes(path);

describe("toolSources", () => {
	it("should run the ffmpeg tools.ffmpeg names, and the ffprobe and ffplay beside it", () => {
		// GIVEN tools.ffmpeg naming Homebrew's keg, with ffprobe and ffplay in the same folder
		const keg = "/opt/homebrew/opt/ffmpeg-full/bin";
		const source = toolSources(
			{ ffmpeg: `${keg}/ffmpeg` },
			"darwin",
			existing(`${keg}/ffmpeg`, `${keg}/ffprobe`, `${keg}/ffplay`),
		);

		// WHEN each tool is looked up
		// THEN all three come from that folder, saying why
		expect(source("ffmpeg")).toEqual({ path: `${keg}/ffmpeg`, from: "tools.ffmpeg" });
		expect(source("ffprobe")).toEqual({ path: `${keg}/ffprobe`, from: "beside tools.ffmpeg" });
		expect(source("ffplay")).toEqual({ path: `${keg}/ffplay`, from: "beside tools.ffmpeg" });
	});

	it("should fall back to PATH's ffprobe when none sits beside the named ffmpeg", () => {
		// GIVEN a static ffmpeg build alone in its folder
		const source = toolSources({ ffmpeg: "/opt/ff/ffmpeg" }, "linux", existing("/opt/ff/ffmpeg"));

		// WHEN ffprobe is looked up
		// THEN PATH's is used, and says so
		expect(source("ffprobe")).toEqual({ path: "ffprobe", from: "PATH" });
	});

	it("should prefer tools.ffprobe over the one beside tools.ffmpeg", () => {
		// GIVEN both settings, and an ffprobe beside the ffmpeg too
		const source = toolSources(
			{ ffmpeg: "/a/ffmpeg", ffprobe: "/b/ffprobe" },
			"linux",
			existing("/a/ffmpeg", "/a/ffprobe", "/b/ffprobe"),
		);

		// WHEN ffprobe is looked up
		// THEN tools.ffprobe wins
		expect(source("ffprobe")).toEqual({ path: "/b/ffprobe", from: "tools.ffprobe" });
	});

	it("should name the problem with a relative path or a missing file, and still give the path", () => {
		// GIVEN a relative ffmpeg path, and an ffprobe path where no file is
		const source = toolSources(
			{ ffmpeg: "~/bin/ffmpeg", ffprobe: "/nowhere/ffprobe" },
			"darwin",
			existing(),
		);

		// WHEN each is looked up
		// THEN each says what's wrong, and keeps the path so the command fails as missing-tool
		expect(source("ffmpeg")).toEqual({
			path: "~/bin/ffmpeg",
			from: "tools.ffmpeg",
			problem: '"~/bin/ffmpeg" isn\'t an absolute path',
		});
		expect(source("ffprobe")).toEqual({
			path: "/nowhere/ffprobe",
			from: "tools.ffprobe",
			problem: "no file at /nowhere/ffprobe",
		});
	});

	it("should take a Windows path and look for ffprobe.exe beside it", () => {
		// GIVEN tools.ffmpeg naming a Gyan build on Windows
		const bin = "C:\\ffmpeg\\bin";
		const source = toolSources(
			{ ffmpeg: `${bin}\\ffmpeg.exe` },
			"win32",
			existing(`${bin}\\ffmpeg.exe`, `${bin}\\ffprobe.exe`),
		);

		// WHEN ffmpeg and ffprobe are looked up
		// THEN both come from that folder
		expect(source("ffmpeg")).toEqual({ path: `${bin}\\ffmpeg.exe`, from: "tools.ffmpeg" });
		expect(source("ffprobe")).toEqual({
			path: `${bin}\\ffprobe.exe`,
			from: "beside tools.ffmpeg",
		});
	});

	it("should take a Windows path written without .exe, as Windows runs it", () => {
		// GIVEN tools.ffmpeg naming ffmpeg.exe without its extension
		const source = toolSources(
			{ ffmpeg: "C:\\ffmpeg\\bin\\ffmpeg" },
			"win32",
			existing("C:\\ffmpeg\\bin\\ffmpeg.exe"),
		);

		// WHEN ffmpeg is looked up
		// THEN it's used as written, with no problem
		expect(source("ffmpeg")).toEqual({ path: "C:\\ffmpeg\\bin\\ffmpeg", from: "tools.ffmpeg" });
	});

	it("should treat an empty setting as unset", () => {
		// GIVEN tools.ffmpeg set to blanks
		const source = toolSources({ ffmpeg: "  " }, "darwin", existing());

		// WHEN ffmpeg is looked up
		// THEN PATH's is used
		expect(source("ffmpeg")).toEqual({ path: "ffmpeg", from: "PATH" });
	});
});

describe("withToolPaths", () => {
	it("should start the named ffmpeg, and other programs by their own name", async () => {
		// GIVEN a run that records what it was asked to start, and tools.ffmpeg set
		const started: Array<string> = [];
		const run = async (file: string): Promise<RunResult> => {
			started.push(file);
			return { code: 0, stdout: "", stderr: "" };
		};
		const tools = withToolPaths(
			run,
			() => Promise.reject(new Error("unused")),
			toolSources({ ffmpeg: "/opt/ff/ffmpeg" }, "linux", existing("/opt/ff/ffmpeg")),
		);

		// WHEN ffmpeg and yt-dlp are run
		await tools.run("ffmpeg", ["-version"]);
		await tools.run("yt-dlp", ["--version"]);

		// THEN ffmpeg is the named one, and yt-dlp is left to PATH
		expect(started).toEqual(["/opt/ff/ffmpeg", "yt-dlp"]);
	});

	it("should start the named ffmpeg for a piped run too", async () => {
		// GIVEN a piped start that records its program
		const started: Array<string> = [];
		const tools = withToolPaths(
			() => Promise.reject(new Error("unused")),
			async (file) => {
				started.push(file);
				return Promise.reject(new Error("stop here"));
			},
			toolSources({ ffmpeg: "/opt/ff/ffmpeg" }, "linux", existing("/opt/ff/ffmpeg")),
		);

		// WHEN ffmpeg is started for a text layer
		await tools.startPiped("ffmpeg", []).catch(() => undefined);

		// THEN it's the named one
		expect(started).toEqual(["/opt/ff/ffmpeg"]);
	});
});

describe("findOnPath", () => {
	it("should find the first folder on PATH that holds the program", () => {
		// GIVEN ffmpeg in the second folder of PATH
		const host = {
			platform: "darwin" as const,
			searchPath: ["/usr/bin", "/opt/homebrew/bin"],
			pathExt: [],
		};

		// WHEN it's looked for
		// THEN that folder's is named, and a missing one is undefined
		expect(findOnPath("ffmpeg", host, existing("/opt/homebrew/bin/ffmpeg"))).toBe(
			"/opt/homebrew/bin/ffmpeg",
		);
		expect(findOnPath("ffprobe", host, existing())).toBeUndefined();
	});

	it("should try PATHEXT's extensions on Windows", () => {
		// GIVEN ffmpeg.exe in a winget links folder
		const links = "C:\\Users\\a\\AppData\\Local\\Microsoft\\WinGet\\Links";
		const host = { platform: "win32" as const, searchPath: [links], pathExt: [".com", ".exe"] };

		// WHEN ffmpeg is looked for
		// THEN the .exe is found
		expect(findOnPath("ffmpeg", host, existing(`${links}\\ffmpeg.exe`))).toBe(
			`${links}\\ffmpeg.exe`,
		);
	});
});

describe("the host's PATH", () => {
	it("should split PATH by the OS's separator, without empty entries", () => {
		// GIVEN a POSIX PATH with an empty entry, and a Windows Path
		// WHEN each is split
		// THEN the folders come out in order
		expect(searchPathOf({ PATH: "/usr/bin::/bin" }, "darwin")).toEqual(["/usr/bin", "/bin"]);
		expect(searchPathOf({ Path: "C:\\a;C:\\b" }, "win32")).toEqual(["C:\\a", "C:\\b"]);
	});

	it("should read PATHEXT on Windows only, with a default", () => {
		// GIVEN no PATHEXT
		// WHEN it's read on Windows and on macOS
		// THEN Windows gets its default extensions, lowercase, and macOS none
		expect(pathExtOf({}, "win32")).toEqual([".com", ".exe", ".bat", ".cmd"]);
		expect(pathExtOf({ PATHEXT: ".EXE" }, "darwin")).toEqual([]);
	});

	it("should tell Debian and Ubuntu, and systems like them, from others", () => {
		// GIVEN os-release files from Ubuntu, Linux Mint, Fedora and Alpine
		// WHEN each is read
		// THEN the first two are Debian-like
		expect(isDebianLike("ID=ubuntu\nID_LIKE=debian\n")).toBe(true);
		expect(isDebianLike('ID=linuxmint\nID_LIKE="ubuntu debian"\n')).toBe(true);
		expect(isDebianLike("ID=fedora\n")).toBe(false);
		expect(isDebianLike("ID=alpine\n")).toBe(false);
	});
});
