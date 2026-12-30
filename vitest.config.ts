// Every unit test in one run: `pnpm test`, or `pnpm test packages/domain` for a part of them.
// Tests sit beside the module they test: src/beats.ts and src/beats.test.ts.

import { configDefaults, defineConfig } from "vitest/config";

/**
 * Tests of POSIX shell scripts: the Unix installer, the worktree hook and the dev sandbox run under
 * sh on macOS and Linux only. Windows has install.ps1, checked by CI's installer-windows job.
 */
const SHELL_SCRIPT_TESTS = [
	"scripts/install.test.ts",
	"scripts/install-path.test.ts",
	"scripts/uninstall.test.ts",
	"scripts/worktree-hook.test.ts",
	"scripts/worktree-hook-tools.test.ts",
	"scripts/dev-sandbox.test.ts",
	"scripts/fake-services.test.ts",
];

export default defineConfig({
	test: {
		globalSetup: "./vitest.temp-folder.ts",
		include: [
			"packages/*/src/**/*.test.ts",
			"apps/*/src/**/*.test.ts",
			// Checks the bundle the CLI carries is the one the page's sources make.
			"apps/review-page/build.test.ts",
			"scripts/*.test.ts",
		],
		// Tests that need ffmpeg, the network or a paid API are opt-in: pnpm test:integration.
		exclude: [
			...configDefaults.exclude,
			"**/*.integration.test.ts",
			...(process.platform === "win32" ? SHELL_SCRIPT_TESTS : []),
		],
		// Test files share their worker process, so Effect and the workspace load once per worker and
		// not once per file: a third less time. No file may leave global state behind, and stubs of
		// the environment and globals are undone after each test.
		isolate: false,
		unstubEnvs: true,
		unstubGlobals: true,
	},
});
