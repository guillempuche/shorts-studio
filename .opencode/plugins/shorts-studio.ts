// OpenCode's plugin for this repository, loaded for every session opened in this checkout. It only
// hands OpenCode's folder to scripts/opencode-plugin.ts, which says what it does. OpenCode calls
// every function this file exports, so it exports only the plugin.

import { fileURLToPath } from "node:url";
import { hooks, runScript } from "../../scripts/opencode-plugin.ts";

// This file is in <checkout>/.opencode/plugins/.
const SCRIPT = fileURLToPath(new URL("../../scripts/worktree-hook.sh", import.meta.url));

export const ShortsStudio = async ({ directory }: { directory: string }) =>
	hooks(directory, runScript(SCRIPT));
