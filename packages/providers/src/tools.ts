// Which ffmpeg, ffprobe and ffplay run: the ones `tools.*` in config.json names, else the ones
// beside a named ffmpeg, else whatever PATH finds. Also what doctor knows about this machine to
// word its fixes: the OS, whether it runs from a clone, and the PATH it searched.

import { posix, win32 } from "node:path";
import type { ToolPaths } from "@shorts-studio/usecases/run-context";
import type { runProcess, startPiped } from "./process.ts";

/** The programs `tools.*` can name. Others always come from PATH. */
const NAMEABLE = ["ffmpeg", "ffprobe", "ffplay"] as const;
type Nameable = (typeof NAMEABLE)[number];

const isNameable = (file: string): file is Nameable =>
	(NAMEABLE as ReadonlyArray<string>).includes(file);

/** Where a tool's path came from, as doctor names it. */
export type ToolFrom = "tools.ffmpeg" | "tools.ffprobe" | "beside tools.ffmpeg" | "PATH";

/**
 * The program a tool name runs. `problem` says why a path the settings gave can't be run; the
 * path is still tried, so the command fails as `missing-tool` and doctor says why.
 */
export interface ToolSource {
	readonly path: string;
	readonly from: ToolFrom;
	readonly problem?: string;
}

/** What fixes and tool rows need to know about the machine. */
export interface Host {
	readonly platform: NodeJS.Platform;
	/** Running from a clone of the repository, where `nix develop` gives every tool. */
	readonly inClone: boolean;
	/** The folders PATH lists, in order: an MCP server started by an app often gets few. */
	readonly searchPath: ReadonlyArray<string>;
	/** Windows' executable extensions (PATHEXT), lowercase; empty elsewhere. */
	readonly pathExt: ReadonlyArray<string>;
	/** Debian, Ubuntu and their kin, which ship an ffmpeg with libass; undefined off Linux. */
	readonly debianLike?: boolean;
	/** Homebrew's keg-only ffmpeg-full, when it's installed but maybe not on PATH. */
	readonly ffmpegKeg?: string;
}

const pathFor = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

/**
 * A function from a tool name to the program to run. `exists` is asked about each named path on
 * every call, so a program installed after the server started is seen without a restart.
 */
export const toolSources = (
	tools: ToolPaths | undefined,
	platform: NodeJS.Platform,
	exists: (path: string) => boolean,
): ((name: Nameable) => ToolSource) => {
	const path = pathFor(platform);
	const named = (value: string, from: ToolFrom): ToolSource => {
		if (!path.isAbsolute(value)) {
			return { path: value, from, problem: `"${value}" isn't an absolute path` };
		}
		// Windows runs `…\ffmpeg` as `…\ffmpeg.exe`, so a path written without it is fine there.
		const found =
			exists(value) ||
			(platform === "win32" && path.extname(value) === "" && exists(`${value}.exe`));
		return found ? { path: value, from } : { path: value, from, problem: `no file at ${value}` };
	};
	return (name) => {
		const ffmpegSetting = tools?.ffmpeg?.trim() || undefined;
		const ffprobeSetting = tools?.ffprobe?.trim() || undefined;
		if (name === "ffmpeg" && ffmpegSetting !== undefined) {
			return named(ffmpegSetting, "tools.ffmpeg");
		}
		if (name === "ffprobe" && ffprobeSetting !== undefined) {
			return named(ffprobeSetting, "tools.ffprobe");
		}
		// A downloaded or keg-only ffmpeg ships its ffprobe and ffplay in the same folder.
		if (name !== "ffmpeg" && ffmpegSetting !== undefined && path.isAbsolute(ffmpegSetting)) {
			const beside = path.join(
				path.dirname(ffmpegSetting),
				platform === "win32" ? `${name}.exe` : name,
			);
			if (exists(beside)) return { path: beside, from: "beside tools.ffmpeg" };
		}
		return { path: name, from: "PATH" };
	};
};

/** `run` and `startPiped`, with the tool names `tools.*` can name swapped for their paths. */
export const withToolPaths = (
	run: typeof runProcess,
	piped: typeof startPiped,
	sourceOf: (name: Nameable) => ToolSource,
): { readonly run: typeof runProcess; readonly startPiped: typeof startPiped } => {
	const resolve = (file: string): string => (isNameable(file) ? sourceOf(file).path : file);
	return {
		run: (file, args, options) => run(resolve(file), args, options),
		startPiped: (file, args, options) => piped(resolve(file), args, options),
	};
};

/**
 * Where PATH finds `name`, as a shell would, or undefined. Only for doctor's wording: the program
 * itself is started by name, and the OS does its own search.
 */
export const findOnPath = (
	name: string,
	host: Pick<Host, "platform" | "searchPath" | "pathExt">,
	isFile: (path: string) => boolean,
): string | undefined => {
	const path = pathFor(host.platform);
	const names =
		host.platform === "win32" && path.extname(name) === ""
			? host.pathExt.map((ext) => `${name}${ext}`)
			: [name];
	for (const dir of host.searchPath) {
		for (const candidate of names) {
			const full = path.join(dir, candidate);
			if (isFile(full)) return full;
		}
	}
	return undefined;
};

/** PATH's folders, without empty entries. */
export const searchPathOf = (
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): ReadonlyArray<string> =>
	(env["PATH"] ?? env["Path"] ?? "")
		.split(platform === "win32" ? ";" : ":")
		.filter((dir) => dir !== "");

/** PATHEXT's extensions, lowercase; Windows' default when it's unset. */
export const pathExtOf = (
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): ReadonlyArray<string> =>
	platform === "win32"
		? (env["PATHEXT"] || ".COM;.EXE;.BAT;.CMD")
				.split(";")
				.filter((ext) => ext !== "")
				.map((ext) => ext.toLowerCase())
		: [];

/** Whether /etc/os-release names Debian or Ubuntu as the system or one it's like. */
export const isDebianLike = (osRelease: string): boolean =>
	/^(ID|ID_LIKE)=.*\b(debian|ubuntu)\b/m.test(osRelease);

/** Where Homebrew puts ffmpeg-full's programs, on Apple Silicon then on Intel. */
export const FFMPEG_KEGS = [
	"/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg",
	"/usr/local/opt/ffmpeg-full/bin/ffmpeg",
] as const;
