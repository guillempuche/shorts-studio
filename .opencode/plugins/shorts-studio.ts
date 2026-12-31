// OpenCode's plugin for this repository, loaded for every session opened in this checkout. The two
// versions of OpenCode start it differently: 1.x calls `server` and 2.x calls `setup`, and each
// ignores the other. `server` is in scripts/opencode-plugin.ts and `setup` in
// scripts/opencode-rules.ts, which say what they do.

import { fileURLToPath } from "node:url";
import { hooks, runScript } from "../../scripts/opencode-plugin.ts";
import { type Context, keepRules } from "../../scripts/opencode-rules.ts";

// This file is in <checkout>/.opencode/plugins/.
const SCRIPT = fileURLToPath(new URL("../../scripts/worktree-hook.sh", import.meta.url));
const CONFIG = fileURLToPath(new URL("../../opencode.jsonc", import.meta.url));

export default {
	id: "shorts-studio",
	server: async ({ directory }: { directory: string }) => hooks(directory, runScript(SCRIPT)),
	setup: (context: Context) => keepRules(context, CONFIG),
};
