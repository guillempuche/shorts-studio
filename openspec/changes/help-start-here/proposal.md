# The top-level help says where to start

Builds on: nothing

## Why

`shorts-studio` with no arguments, and `shorts-studio --help`, print a one-line description and every subcommand, with `doctor` near the end, and nothing says how to begin. The steps are in the README and the getting-started doc, which someone who just installed the binary hasn't opened yet.

## What Changes

- The top-level help ends with a `START HERE` block: `doctor` until it ends with `Ready.`, `post create --post <slug>`, `post show --post <slug>` for where a post stands and its next step, `mcp serve` or the make-shorts skill for agents, and the getting-started doc's address.
- Only the top-level help gets it, with or without `--json`: a command's own help (`post --help`) and a usage error don't change, and bare `shorts-studio --json` still prints its one usage-error object.

## Out of scope

- The order of the subcommands in the help: unchanged.
- The MCP server's instructions: they already start agents at `post_list` and `post_show`.
- Any JSON output.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: the top-level help ends with where to start.

## Impact

- `apps/cli/src/cli.ts` (the help presenter), its tests, `CHANGELOG.md`.
