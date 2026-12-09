import { describe, expect, it } from "vitest";
import {
	aubioFix,
	missingToolDetail,
	missingToolFix,
	noLibassFix,
	noLibassTakumiFix,
	noZscaleFix,
	ytDlpInstall,
	ytDlpUpdate,
} from "./tool-fixes.ts";
import type { Host } from "./tools.ts";

const host = (overrides: Partial<Host> = {}): Host => ({
	platform: "darwin",
	inClone: false,
	searchPath: ["/usr/bin", "/bin"],
	pathExt: [],
	...overrides,
});

describe("ffmpeg fixes", () => {
	it("should tell a macOS binary user to install ffmpeg-full and name it, never nix develop", () => {
		// GIVEN the installed binary on a Mac without ffmpeg-full
		// WHEN the fix for an ffmpeg without libass is worded
		const fix = noLibassFix(host());

		// THEN it names the brew formula, the setting and Takumi, and not Nix
		expect(fix).toContain("`brew install ffmpeg-full`");
		expect(fix).toContain("tools.ffmpeg");
		expect(fix).toContain('render.text to "takumi"');
		expect(fix).not.toContain("nix develop");
	});

	it("should print the keg's own path once ffmpeg-full is installed", () => {
		// GIVEN ffmpeg-full installed in Homebrew's keg on Apple Silicon
		const keg = "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg";

		// WHEN the fix is worded
		const fix = noLibassFix(host({ ffmpegKeg: keg }));

		// THEN it asks only to name that path
		expect(fix).toContain(`Set tools.ffmpeg in config.json (or SHORTS_TOOLS_FFMPEG) to ${keg}`);
		expect(fix).not.toContain("brew install");
	});

	it("should name nix develop first inside a clone", () => {
		// GIVEN a run from a clone of the repository
		// WHEN the fix is worded
		const fix = noLibassFix(host({ inClone: true }));

		// THEN the Nix shell comes first, and the OS's install after it
		expect(fix).toMatch(/^In this clone, enter the Nix shell \(nix develop\)\. Otherwise: `brew/);
	});

	it("should give apt on Debian-like Linux, winget on Windows, and a general line elsewhere", () => {
		// GIVEN Ubuntu, Windows and Fedora
		// WHEN the zscale fix is worded on each
		// THEN each names its own way
		expect(noZscaleFix(host({ platform: "linux", debianLike: true }))).toBe(
			"`sudo apt install ffmpeg`.",
		);
		expect(noZscaleFix(host({ platform: "win32" }))).toContain("`winget install Gyan.FFmpeg`");
		expect(noZscaleFix(host({ platform: "linux", debianLike: false }))).toContain(
			"your distribution's ffmpeg built with libass and libzimg",
		);
	});

	it("should say nothing needs doing while Takumi draws the text", () => {
		// GIVEN an ffmpeg without libass while render.text is takumi
		// WHEN the fix is worded
		// THEN it says so, and how to get libass for ASS
		expect(noLibassTakumiFix(host())).toMatch(/^Nothing to do while render.text is "takumi"\./);
	});
});

describe("a tool that didn't start", () => {
	it("should list the PATH searched, and name the setting and a restart", () => {
		// GIVEN no ffmpeg on an MCP server's short PATH
		const source = { path: "ffmpeg", from: "PATH" as const };

		// WHEN its row is worded
		// THEN the detail lists the PATH, and the fix names tools.ffmpeg and the restart
		expect(missingToolDetail(host(), source)).toBe("not found on PATH (/usr/bin:/bin)");
		const fix = missingToolFix(host(), source, "tools.ffmpeg");
		expect(fix).toContain("set tools.ffmpeg to its absolute path");
		expect(fix).toContain("restart it after the fix");
	});

	it("should blame the setting when the path it gives can't run", () => {
		// GIVEN tools.ffmpeg naming no file
		const source = {
			path: "/nowhere/ffmpeg",
			from: "tools.ffmpeg" as const,
			problem: "no file at /nowhere/ffmpeg",
		};

		// WHEN its row is worded
		// THEN it names the setting, and the fix says to set or unset it, then restart
		expect(missingToolDetail(host(), source)).toBe(
			"no file at /nowhere/ffmpeg (set by tools.ffmpeg)",
		);
		expect(missingToolFix(host(), source, "tools.ffmpeg")).toMatch(
			/^Set tools\.ffmpeg to the absolute path of the program, or unset it.*restart it/,
		);
	});

	it("should ask whether a named program can run, not to name it again", () => {
		// GIVEN tools.ffmpeg naming a file that is there but won't start
		const source = { path: "/opt/ff/ffmpeg", from: "tools.ffmpeg" as const };

		// WHEN its fix is worded
		// THEN it asks to check that file, and doesn't suggest setting tools.ffmpeg as if unset
		expect(missingToolFix(host(), source, "tools.ffmpeg")).toMatch(
			/^Check that \/opt\/ff\/ffmpeg is a program this user can run/,
		);
	});

	it("should say when PATH is empty", () => {
		// GIVEN no PATH at all
		// WHEN the row is worded
		// THEN it says so
		expect(missingToolDetail(host({ searchPath: [] }), { path: "ffmpeg", from: "PATH" })).toBe(
			"not found: PATH is empty",
		);
	});
});

describe("aubio and yt-dlp fixes", () => {
	it("should install aubio with Homebrew on macOS and apt on Debian, and say Windows has none", () => {
		// GIVEN macOS, Debian and Windows
		// WHEN the aubio fix is worded
		// THEN each fits
		expect(aubioFix(host())).toBe("`brew install aubio` to cut music on its beat.");
		expect(aubioFix(host({ platform: "linux", debianLike: true }))).toContain("aubio-tools");
		expect(aubioFix(host({ platform: "win32" }))).toContain("no Windows package");
	});

	it("should never suggest pip, which PEP 668 refuses", () => {
		// GIVEN every OS
		const all = (["darwin", "linux", "win32"] as const).flatMap((platform) => [
			ytDlpInstall(host({ platform })),
			ytDlpUpdate(host({ platform })),
		]);

		// WHEN the yt-dlp fixes are worded
		// THEN none uses pip, and Linux uses pipx
		expect(all.join(" ")).not.toMatch(/\bpip install/);
		expect(ytDlpInstall(host({ platform: "linux" }))).toBe("`pipx install yt-dlp`");
	});

	it("should also name the update for a yt-dlp installed another way", () => {
		// GIVEN a Mac whose yt-dlp came from pip, as an earlier fix said
		// WHEN the update fix is worded
		// THEN it offers Homebrew's, and the way it was installed, standalone builds included
		expect(ytDlpUpdate(host())).toBe(
			"`brew upgrade yt-dlp`, or the way it was installed (`yt-dlp -U` for its standalone build)",
		);
	});
});
