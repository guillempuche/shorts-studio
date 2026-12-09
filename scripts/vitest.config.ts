// The repository scripts' own tests, beside each script (verify-flows.ts and verify-flows.test.ts).

import { configDefaults, defineConfig } from "vitest/config";

/**
 * Tests of POSIX shell scripts: the Unix installer, the worktree hook and the dev sandbox run under
 * sh on macOS and Linux only. Windows has install.ps1, checked by CI's installer-windows job.
 */
const SHELL_SCRIPT_TESTS = [
	"scripts/install.test.ts",
	"scripts/worktree-hook.test.ts",
	"scripts/dev-sandbox.test.ts",
	"scripts/fake-services.test.ts",
];

export default defineConfig({
	test: {
		include: ["scripts/*.test.ts"],
		exclude: [
			...configDefaults.exclude,
			...(process.platform === "win32" ? SHELL_SCRIPT_TESTS : []),
		],
	},
});
