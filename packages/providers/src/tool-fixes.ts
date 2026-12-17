// How to get each tool on the machine doctor runs on. `nix develop` only works in a clone of the
// repository, so it's named only there; anyone else gets their OS's own install.

import { MCP_RESTART } from "@shorts-studio/usecases/run-context";
import type { Host, ToolSource } from "./tools.ts";

/** In a clone, the Nix shell brings every tool; outside one, `rest` is the way. */
const inCloneFirst = (host: Host, rest: string): string =>
	host.inClone ? `In this clone, enter the Nix shell (nix develop). Otherwise: ${rest}` : rest;

/** How to get an ffmpeg with libass and zscale on this OS. */
export const ffmpegInstall = (host: Host): string => {
	switch (host.platform) {
		case "darwin":
			// Homebrew's plain ffmpeg has neither libass nor zscale; ffmpeg-full is keg-only. A
			// `$(…)` would only expand in a shell, so before it's installed the fix says how to find it.
			return host.ffmpegKeg === undefined
				? "`brew install ffmpeg-full`, then set tools.ffmpeg in config.json (or SHORTS_TOOLS_FFMPEG) to the folder `brew --prefix ffmpeg-full` prints, followed by /bin/ffmpeg: Homebrew keeps it off PATH."
				: `Set tools.ffmpeg in config.json (or SHORTS_TOOLS_FFMPEG) to ${host.ffmpegKeg}, Homebrew's ffmpeg-full, which it keeps off PATH.`;
		case "win32":
			return "`winget install Gyan.FFmpeg`, then open a new terminal.";
		case "linux":
			return host.debianLike === true
				? "`sudo apt install ffmpeg`."
				: "Install your distribution's ffmpeg built with libass and libzimg (`ffmpeg -filters` lists subtitles and zscale).";
		default:
			return "Install an ffmpeg built with libass and libzimg (`ffmpeg -filters` lists subtitles and zscale).";
	}
};

const restartNote = (source: ToolSource): string =>
	source.from === "PATH" ? "" : ` ${MCP_RESTART}`;

/** The fix for an ffmpeg or ffprobe that didn't start. */
export const missingToolFix = (host: Host, source: ToolSource, setting: string): string => {
	if (source.problem !== undefined) {
		return `Set ${setting} to the absolute path of the program, or unset it to use the one on PATH.${restartNote(source)}`;
	}
	// The settings named a file that is there, so it's the file that won't start.
	if (source.from !== "PATH") {
		return `Check that ${source.path} is a program this user can run, or set ${setting} to another one, or unset it to use the one on PATH. ${MCP_RESTART}`;
	}
	return `${inCloneFirst(host, ffmpegInstall(host))} If it's installed but not on this PATH (an MCP server started by an app gets a short one), set ${setting} to its absolute path. ${MCP_RESTART}`;
};

/**
 * Why a tool that started ended with an error: where it is, how it ended and its last words, such
 * as dyld naming a library an upgrade removed.
 */
export const brokenToolDetail = (
	where: string,
	result: { readonly code: number | null; readonly stderr: string },
): string => {
	const said = result.stderr.trim().split("\n").at(-1) ?? "";
	const ended = result.code === null ? "was stopped" : `exited ${result.code}`;
	return `${where} is there but ${ended}${said === "" ? "" : `: ${said}`}`;
};

/** The fix for an ffmpeg or ffprobe that is there but fails to run. */
export const brokenToolFix = (host: Host, setting: string): string =>
	`Reinstall it: an upgrade can leave it without a library it needs. ${inCloneFirst(host, ffmpegInstall(host))} Or set ${setting} to another one. ${MCP_RESTART}`;

/** Why a tool didn't start, with where its path came from. */
export const missingToolDetail = (host: Host, source: ToolSource): string => {
	if (source.problem !== undefined) return `${source.problem} (set by ${source.from})`;
	if (source.from !== "PATH") return `${source.path} didn't start (${source.from})`;
	return host.searchPath.length === 0
		? "not found: PATH is empty"
		: `not found on PATH (${host.searchPath.join(host.platform === "win32" ? ";" : ":")})`;
};

/** The fix for an ffmpeg without libass, while ASS draws the captions. */
export const noLibassFix = (host: Host): string =>
	`${inCloneFirst(host, ffmpegInstall(host))} Or set render.text to "takumi" in config.json, which draws the text without libass (it wraps lines differently).`;

/** The fix for an ffmpeg without libass, while Takumi draws the captions. */
export const noLibassTakumiFix = (host: Host): string =>
	`Nothing to do while render.text is "takumi". To draw with ASS, which needs libass: ${inCloneFirst(host, ffmpegInstall(host))}`;

/** The fix for an ffmpeg without zscale, which HDR clips need. */
export const noZscaleFix = (host: Host): string => inCloneFirst(host, ffmpegInstall(host));

/** How to install aubio, for cutting music on its beat. */
export const aubioFix = (host: Host): string => {
	const install = (() => {
		switch (host.platform) {
			case "darwin":
				return "`brew install aubio`";
			case "linux":
				return host.debianLike === true
					? "`sudo apt install aubio-tools`"
					: "Install your distribution's aubio (it provides aubiotrack)";
			case "win32":
				return undefined;
			default:
				return "Install aubio (it provides aubiotrack)";
		}
	})();
	if (install === undefined) {
		return "aubio has no Windows package: music is cut into beats of equal length.";
	}
	return `${inCloneFirst(host, install)} to cut music on its beat.`;
};

/** How to install yt-dlp, which pip refuses on most systems now (PEP 668). */
export const ytDlpInstall = (host: Host): string => {
	switch (host.platform) {
		case "darwin":
			return "`brew install yt-dlp`";
		case "win32":
			return "`winget install yt-dlp.yt-dlp`, then open a new terminal";
		default:
			return "`pipx install yt-dlp`";
	}
};

/**
 * How to update yt-dlp the way `ytDlpInstall` installed it, or the way it was installed before:
 * earlier versions of this fix said pip, and a standalone build updates itself.
 */
export const ytDlpUpdate = (host: Host): string => {
	const usual = (() => {
		switch (host.platform) {
			case "darwin":
				return "`brew upgrade yt-dlp`";
			case "win32":
				return "`winget upgrade yt-dlp.yt-dlp`";
			default:
				return "`pipx upgrade yt-dlp`";
		}
	})();
	return `${usual}, or the way it was installed (\`yt-dlp -U\` for its standalone build)`;
};
