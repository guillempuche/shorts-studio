// CapCut desktop, only looked at: which version is installed, and where it keeps its projects.
// It's never started, and nothing of it is changed.
//
// On macOS the app is found by its bundle id through Spotlight, wherever it's installed, then in
// the two Applications folders; SHORTS_CAPCUT_APP names it instead, for tests. Its version is
// CFBundleVersion, the one CapCut writes in its projects: the short version can say 9.9 while its
// projects say 10.0.0-beta5. Elsewhere there's no version to read, so the export can't warn.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { firstLine } from "@shorts-studio/kernel";
import type { ProviderContext } from "@shorts-studio/manifest";
import { ProviderEnv } from "@shorts-studio/manifest";
import { CapcutApp } from "@shorts-studio/usecases/render/ports";
import { Effect, Layer } from "effect";

/** CapCut desktop's macOS bundle id. */
export const BUNDLE_ID = "com.lemon.lvoverseas";

/** What the lookup reads of this machine; the layer passes the real ones. */
export interface System {
	readonly platform: NodeJS.Platform;
	readonly home: string;
	readonly env: NodeJS.ProcessEnv;
	/** Where to look when Spotlight doesn't find it. */
	readonly appFolders: ReadonlyArray<string>;
}

/** CapCut's projects folder, under ~/Movies on macOS and the local app data folder on Windows. */
const PROJECTS_SUBPATH = ["CapCut", "User Data", "Projects", "com.lveditor.draft"] as const;

/** Where CapCut keeps its projects; undefined where CapCut desktop doesn't run. */
export const projectsDirOf = (system: System): string | undefined => {
	// macOS paths, built the same way whatever OS runs the code (a test may stand in for a Mac).
	if (system.platform === "darwin") return posix.join(system.home, "Movies", ...PROJECTS_SUBPATH);
	if (system.platform === "win32") {
		const localAppData = system.env["LOCALAPPDATA"] ?? join(system.home, "AppData", "Local");
		return join(localAppData, ...PROJECTS_SUBPATH);
	}
	return undefined;
};

/** A program's output, or undefined when it can't start or fails. Stops it when `signal` aborts. */
const outputOf = async (
	ctx: ProviderContext,
	file: string,
	args: ReadonlyArray<string>,
	signal: AbortSignal,
): Promise<string | undefined> => {
	const result = await ctx.run(file, args, { signal }).catch(() => undefined);
	return result?.code === 0 ? result.stdout : undefined;
};

/**
 * Spotlight's pick among the copies it finds: one in an Applications folder before any other, so
 * an old copy in Downloads or the Trash doesn't give a wrong version.
 */
export const installedCopy = (
	found: string,
	appFolders: ReadonlyArray<string>,
): string | undefined => {
	const copies = found
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
	return (
		copies.find((copy) => appFolders.some((folder) => copy.startsWith(`${folder}/`))) ?? copies[0]
	);
};

/** The app's folder: named, found by Spotlight, or in an Applications folder. */
const findApp = async (
	ctx: ProviderContext,
	system: System,
	signal: AbortSignal,
): Promise<string | undefined> => {
	const named = system.env["SHORTS_CAPCUT_APP"];
	if (named !== undefined && named !== "") return named;
	const query = `kMDItemCFBundleIdentifier == '${BUNDLE_ID}'`;
	const found = await outputOf(ctx, "mdfind", [query], signal);
	const spotlight = found === undefined ? undefined : installedCopy(found, system.appFolders);
	if (spotlight !== undefined) return spotlight;
	return system.appFolders
		.map((folder) => posix.join(folder, "CapCut.app"))
		.find((app) => existsSync(app));
};

const versionOf = async (
	ctx: ProviderContext,
	app: string,
	signal: AbortSignal,
): Promise<string | undefined> => {
	const plist = posix.join(app, "Contents", "Info.plist");
	// plutil reads the binary plists some apps ship, not only XML ones.
	const output = await outputOf(
		ctx,
		"plutil",
		["-extract", "CFBundleVersion", "raw", plist],
		signal,
	);
	const version = firstLine(output ?? "");
	return version === "" ? undefined : version;
};

export const capcutApp = (ctx: ProviderContext, system: System): CapcutApp["Service"] => ({
	version: () =>
		system.platform === "darwin"
			? Effect.promise(async (signal) => {
					const app = await findApp(ctx, system, signal);
					return app === undefined ? undefined : versionOf(ctx, app, signal);
				})
			: Effect.succeed(undefined),
	projectsDir: projectsDirOf(system),
});

export const capcutAppLayer = Layer.effect(
	CapcutApp,
	ProviderEnv.useSync((ctx) =>
		capcutApp(ctx, {
			platform: process.platform,
			home: homedir(),
			env: process.env,
			appFolders: ["/Applications", join(homedir(), "Applications")],
		}),
	),
);
