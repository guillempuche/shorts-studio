# Agents act only on what they meant

Builds on: nothing

## Why

A review of the CLI as AI agents use it, from loose human prompts, found three ways an agent can do more than it meant:

- **One post's content goes into many posts.** Every one-post command also takes `--day`, `--in-stage` and a comma-separated `--post`, even when its values belong to one post. `script set --day today --text "…"` writes the same script into every post of the day and exits 0. The same goes for an audio file, a URL, a beat or word number, a platform's numbers.
- **MCP spends without a dry run.** Over MCP a spending tool spends as soon as `dryRun` is left out, while the CLI only runs a dry run without `--yes`. The only gate is the MCP client's approval prompt, which many setups turn off.
- **The user's decisions are guarded only against Claude Code.** `script approve`, `post review` and the other decisions refuse without a terminal, or with `CLAUDECODE` set. An agent with a pseudo-terminal and no `CLAUDECODE` (Codex, say) passes.

## What Changes

- **Per-post values refuse a batch.** Each operation names the parameters whose values belong to one post (`perPost`). Given with `--day`, `--in-stage` or more than one `--post`, the command fails with `usage` before reading any post, naming the flag and telling the agent to name the one post. Everything else still runs on several posts, including `image generate --beat` (a spending batch shows every post's dry run first) and `post review --decision`.
- **MCP needs `yes`.** A spending tool that needs `--yes` on the CLI takes `yes` over MCP and follows the CLI's rule: without it, it runs its dry run and fails with `needs-confirmation`, carrying the estimate and the next step, or fails as the real run would, or runs at $0. Transcription doesn't need it. A dry run's real-run step carries `yes: true` (and `--yes` on the CLI) from one place. **BREAKING** for MCP clients that spend without `dryRun`.
- **Decisions ask the person, outside the shell.** Codex's sandbox variables join `CLAUDECODE` as agent markers. Once the terminal checks pass, a decision asks once more: a system dialog on a Mac at its screen, else a typed `yes` in the terminal. A batch asks once. Declined, nothing is recorded.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: batches refuse per-post values; spending tools take `yes`; next steps carry `yes`; decisions need the person's confirmation.
- `spend-budget`: the "dry run without confirmation" rule holds on both surfaces.

## Impact

- `packages/usecases/src/operation.ts`, `confirm.ts` (new), `steps.ts`, `inputs.ts`, `context.ts`, the operations that declare `perPost` or record a decision, `image-requests.ts`.
- `apps/cli/src/cli.ts`, `apps/mcp/src/mcp.ts`, `packages/providers/src/node.ts`.
- `docs/architecture.md`, the make-shorts skill, `CHANGELOG.md`.

Not part of this change: the review's medium and low findings (help text written with MCP names, flag shapes, `result`/`results`, `post list --day`, the program name in `cli`, exit code 3 for two meanings).
