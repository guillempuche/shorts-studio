import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import type { RunResult } from "@shorts-studio/kernel";
import { capcutAppContract } from "@shorts-studio/usecases/test/capcut-app.contract";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { BUNDLE_ID, capcutApp, installedCopy, type System } from "./capcut-app.ts";
import { providerContext } from "./test/context.ts";

/** A machine where each program prints what `answers` says, recording every call. */
const machine = (answers: Readonly<Record<string, RunResult>>) => {
	const calls: Array<ReadonlyArray<string>> = [];
	const ctx = providerContext({
		run: async (file, args) => {
			calls.push([file, ...args]);
			return answers[file] ?? { code: 1, stdout: "", stderr: "not found" };
		},
	});
	return { ctx, calls };
};

const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: "" });

const mac = (changes: Partial<System> = {}): System => ({
	platform: "darwin",
	home: "/Users/someone",
	env: {},
	appFolders: [],
	...changes,
});

capcutAppContract("CapCut on a Mac", {
	make: (version) =>
		capcutApp(
			machine(
				version === undefined
					? { mdfind: ok("") }
					: { mdfind: ok("/Applications/CapCut.app\n"), plutil: ok(`${version}\n`) },
			).ctx,
			mac({ appFolders: ["/Applications"] }),
		),
});

describe("installedCopy", () => {
	it("should prefer a copy in an Applications folder over others Spotlight finds", () => {
		// GIVEN Spotlight finding an old copy in Downloads first, then the installed one
		const found = "/Users/someone/Downloads/CapCut.app\n/Applications/CapCut.app\n";

		// WHEN the installed copy is picked
		// THEN it's the one in Applications, or the first when none is there
		expect(installedCopy(found, ["/Applications"])).toBe("/Applications/CapCut.app");
		expect(installedCopy(found, ["/Elsewhere"])).toBe("/Users/someone/Downloads/CapCut.app");
		expect(installedCopy("\n", ["/Applications"])).toBeUndefined();
	});
});

describe("capcutApp", () => {
	it("should read the version of the app Spotlight finds by its bundle id", async () => {
		// GIVEN a Mac where Spotlight finds CapCut, version 10.0.0-beta5
		const { ctx, calls } = machine({
			mdfind: ok("/Apps/CapCut.app\n"),
			plutil: ok("10.0.0-beta5\n"),
		});

		// WHEN its version is asked for
		const version = await Effect.runPromise(capcutApp(ctx, mac()).version());

		// THEN it's the app's CFBundleVersion, found by the bundle id
		expect(version).toBe("10.0.0-beta5");
		expect(calls).toEqual([
			["mdfind", `kMDItemCFBundleIdentifier == '${BUNDLE_ID}'`],
			["plutil", "-extract", "CFBundleVersion", "raw", "/Apps/CapCut.app/Contents/Info.plist"],
		]);
	});

	it("should read the app SHORTS_CAPCUT_APP names, without asking Spotlight", async () => {
		// GIVEN SHORTS_CAPCUT_APP naming an app
		const { ctx, calls } = machine({ plutil: ok("9.8.0\n") });
		const system = mac({ env: { SHORTS_CAPCUT_APP: "/tmp/Fake.app" } });

		// WHEN its version is asked for
		const version = await Effect.runPromise(capcutApp(ctx, system).version());

		// THEN that app's version comes back
		expect(version).toBe("9.8.0");
		expect(calls.map(([file]) => file)).toEqual(["plutil"]);
	});

	it("should fall back to an Applications folder when Spotlight finds nothing", async () => {
		// GIVEN Spotlight finds nothing, and CapCut is in the user's own Applications folder
		const apps = mkdtempSync(join(tmpdir(), "apps-"));
		mkdirSync(join(apps, "CapCut.app"));
		const { ctx, calls } = machine({ mdfind: ok(""), plutil: ok("10.1.0") });

		// WHEN its version is asked for
		const version = await Effect.runPromise(
			capcutApp(ctx, mac({ appFolders: ["/nowhere", apps] })).version(),
		);

		// THEN the app there is read
		expect(version).toBe("10.1.0");
		expect(calls.at(-1)?.at(-1)).toBe(posix.join(apps, "CapCut.app", "Contents", "Info.plist"));
	});

	it("should find no version when CapCut isn't installed, or its version can't be read", async () => {
		// GIVEN a Mac without CapCut, and one where plutil fails
		const none = machine({ mdfind: ok("") });
		const unreadable = machine({ mdfind: ok("/Apps/CapCut.app") });

		// WHEN the version is asked for on each
		// THEN there is none, and nothing fails
		expect(await Effect.runPromise(capcutApp(none.ctx, mac()).version())).toBeUndefined();
		expect(await Effect.runPromise(capcutApp(unreadable.ctx, mac()).version())).toBeUndefined();
	});

	it("should run nothing on Windows or Linux, and know CapCut's projects folder only where it runs", async () => {
		// GIVEN Windows, with its local app data folder, and Linux
		const { ctx, calls } = machine({});
		const windows: System = {
			platform: "win32",
			home: "C:\\Users\\someone",
			env: { LOCALAPPDATA: "D:\\Local" },
			appFolders: [],
		};
		const linux: System = { platform: "linux", home: "/home/someone", env: {}, appFolders: [] };

		// WHEN each is looked at
		const onWindows = capcutApp(ctx, windows);
		const onLinux = capcutApp(ctx, linux);

		// THEN neither has a version, and no program ran
		expect(await Effect.runPromise(onWindows.version())).toBeUndefined();
		expect(await Effect.runPromise(onLinux.version())).toBeUndefined();
		expect(calls).toEqual([]);
		// AND only Windows and macOS have a projects folder
		expect(onWindows.projectsDir).toBe(
			join("D:\\Local", "CapCut", "User Data", "Projects", "com.lveditor.draft"),
		);
		expect(onLinux.projectsDir).toBeUndefined();
		expect(capcutApp(ctx, mac()).projectsDir).toBe(
			"/Users/someone/Movies/CapCut/User Data/Projects/com.lveditor.draft",
		);
	});
});
