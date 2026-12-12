// The shared test setup, plus the build's own test beside build.ts, which checks the bundle the CLI
// carries is the one its sources make.

import { defineConfig, mergeConfig } from "vitest/config";
import shared from "../../vitest.shared.ts";

export default mergeConfig(
	shared,
	defineConfig({ test: { include: ["src/**/*.test.ts", "build.test.ts"] } }),
);
