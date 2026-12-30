// Opt-in tests that need ffmpeg, the network or a paid API: pnpm test:integration.

import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globalSetup: "./vitest.temp-folder.ts",
		include: ["packages/*/src/**/*.integration.test.ts", "apps/*/src/**/*.integration.test.ts"],
		fileParallelism: false,
		testTimeout: 120_000,
	},
});
