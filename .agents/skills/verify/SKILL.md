---

name: verify
description: Use a shorts-studio change the way a user or an agent would before it is committed or goes into a pull request - run the CLI commands and MCP tools it touches in a sandbox with fake keys and scratch posts, look at the pictures and video it makes - and write the proof as the PR's `## Verification` section. Use this skill before committing or opening or updating a PR that touches apps/, packages/ or a skill's commands, and whenever asked to verify, try, check or prove a change works ("verify this", "try it as a user", "does it really work"), even when the request doesn't say "verify". Not for debugging while building, and never against the user's real posts, keys or Keychain.
compatibility: Needs the repository's nix develop shell (Node 26, FFmpeg with libass).
---

# Verify a change before its commit or pull request

Tests and types pass on changes that still fail when used. Run what changed the way a person or an agent would, and leave the proof: each step, what you saw, and whether it passed. The `pr` skill puts the result in the PR body. For a commit without a PR, tell the user the result before showing the commit preview.

## Gotchas

- **Never unset a key to test "missing key".** The CLI then falls back to the Keychain. `sandbox.sh` sets `USER` to an account that doesn't exist, so the lookup finds nothing; keep it that way.
- **Commands that record the user's decision are theirs.** Every operation that calls `requireUser` (`grep -rn "requireUser(" packages/usecases/src/operations`) refuses in an agent's shell. Never work around that with a pseudo-terminal, and never write a decision into `post.json` yourself. Ask the user to run the command in their own terminal (give it whole, with `SHORTS_SANDBOX=1 SHORTS_SANDBOX_DIR=<the run's folder>` in front), build the state in memory (step 3), or mark the step `not walked: needs the user`.
- **A paid provider is safe to call only at the dead port or at this run's fake.** Before any real paid run, `doctor` must show every paid provider's `SHORTS_<ID>_URL` at `127.0.0.1:9` or at exactly the address on the first line of `$SANDBOX/fakes/<id>.url`. Anything else: stop. A provider with no such row has no `PaidService` id or no URL override: fix the provider, or leave its step `not walked`.
- **A fake refuses after a long pause.** A fake exits after 120 minutes without a request, and its provider falls back to the dead port. Run `fake-services.sh` again.
- **Anything that writes outside `$SANDBOX`** (a cache folder, a vault, a download) must be pointed into it first, or its step is `not walked`.

## 1. Which flows

```bash
pnpm verify:flows            # against origin/main; pass another base to compare with it
```

It prints the flows of [`scripts/verify-flows.ts`](../../../scripts/verify-flows.ts) that the branch's changes need (commits, uncommitted work and new files), each with what to walk. Walk every one, and also what the change adds that no flow describes yet. Exit codes are in [docs/architecture.md](../../../docs/architecture.md#exit-codes).

- **Nothing printed** (docs, OpenSpec, CI, tests, a refactor no user sees): write `No flow: <reason>` and go to step 5.
- **The change adds a command or a kind of output:** add its flow to the map in the same PR. Its test fails while a file under `apps/`, `packages/` or `bin/` belongs to no flow. A flow that takes more than a few lines to walk goes in `references/<flow>.md`, linked from here with when to read it.

## 2. Set up the sandbox

From the repository root, inside `nix develop`:

```bash
. .agents/skills/verify/scripts/sandbox.sh      # scratch folders, fake keys, dead provider ports
.agents/skills/verify/scripts/sample-media.sh   # tone, a long tone, click track, test video and image in $SANDBOX/media; `clips` adds phone-like videos
.agents/skills/verify/scripts/fake-services.sh  # only when a walk needs a paid call: local fakes of FAL, Together, ElevenLabs and Fish Audio
bin/shorts-studio doctor
```

If `sandbox.sh` fails, stop the walk: it couldn't be sure that every paid provider is blocked. Fix what its message names, then source it again before running anything else.

With the fakes started, `audio transcribe` gives placeholder words over the whole audio and `image generate` gives colour cards, and the sandbox's own ledger records what they would cost. The sandbox uses a fake only while it answers the token in its `fakes/<id>.url`, so a stopped fake or anything else on that port gets the dead port. Write `SHORTS_SANDBOX=1 SHORTS_SANDBOX_DIR="$SANDBOX"` in front of every paid command, so the permission prompt shows it runs in the sandbox.

`sandbox.sh` reads the providers from every package's code, so it covers a new one without edits. Run every command of the walk in that same shell. Use only the sample media, never the user's files; a flow that needs another kind of file adds it to `sample-media.sh`.

## 3. Walk each flow

For each step: do it, look, and write down what you saw, not what you expected.

- **CLI:** keep the command, the exit code and the part of the output that proves the step, never a whole JSON body.
- **MCP:** start `bin/shorts-studio mcp serve` in the sandbox's shell, write its process id to `$SANDBOX/mcp.pid` (`echo $! > "$SANDBOX/mcp.pid"`: the next command's shell won't know `$!`), and send JSON-RPC lines on stdin: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`.
- **Spending commands:** `--dry-run` first and show the estimate; the real run only against the dead port or this run's fakes, after `doctor` shows them (see the gotchas).
- **States past the user's decision:** build the post in memory with `packages/usecases/src/test/{posts,fakes}.ts`, on a context from `makeContext` (`packages/manifest/src/infra/node.ts`), from a scratch `.ts` in `$SANDBOX` run with `node` in the sandbox's shell. `testContext` only works inside a test.
- **Pictures and video:** look at every picture the change makes. For a video, extract a frame per beat (`ffmpeg -ss <t> -i draft.mp4 -frames:v 1 frame-<n>.png`) and check that the text is placed and readable, nothing is cut off, and the motion is the one expected. Pictures stay in `$SANDBOX`, never in a commit.
- **The change's own path** too: the new flag, the fixed case, the error that now says something else.
- **The `attempts` flow** has its own walk: [references/attempts.md](references/attempts.md). Read it when `pnpm verify:flows` prints `attempts`.
- **The `brands` flow** has its own walk: [references/brands.md](references/brands.md). Read it when `pnpm verify:flows` prints `brands`.
- **The `clips` flow** has its own walk: [references/clips.md](references/clips.md). Read it when `pnpm verify:flows` prints `clips`.
- **The `cover` flow** has its own walk: [references/cover.md](references/cover.md). Read it when `pnpm verify:flows` prints `cover`.
- **The `look` flow** has its own walk: [references/look.md](references/look.md). Read it when `pnpm verify:flows` prints `look`.
- **The `notes` flow** has its own walk: [references/notes.md](references/notes.md). Read it when `pnpm verify:flows` prints `notes`.
- **The `worlds` flow** has its own walk: [references/worlds.md](references/worlds.md). Read it when `pnpm verify:flows` prints `worlds`.
- **The `outbox` flow** has its own walk: [references/outbox.md](references/outbox.md). Read it when `pnpm verify:flows` prints `outbox`.
- **The `page` flow** has its own walk: [references/page.md](references/page.md). Read it when `pnpm verify:flows` prints `page`.
- **The `preview` flow** has its own walk: [references/preview.md](references/preview.md). Read it when `pnpm verify:flows` prints `preview`.
- **The `release` flow** has its own walk: [references/release.md](references/release.md). Read it when `pnpm verify:flows` prints `release`.
- **The `slides` flow** has its own walk: [references/slides.md](references/slides.md). Read it when `pnpm verify:flows` prints `slides`.

## 4. When a step fails

1. Read the error and its `fix`, fix the cause, and walk the flow again from its first step.
2. Count the rounds of fixing for the same failing step.
3. **After three rounds that don't make it pass, stop.** Tell the user the flow and step, what you saw, the three things you tried, and the output. Don't commit or open the PR, and don't write the step as passed.

A step that can't be walked here is `not walked`, with the reason. It is never `pass`.

## 5. Write `## Verification`

The `pr` skill puts this section in the PR body as it is, in place of its own `## Verification`. The Verification workflow checks it on every pull request with `scripts/check-verification.ts`, so keep its shape exactly. To check it before pushing: `PR_BODY="$(cat body.md)" node scripts/check-verification.ts`.

```markdown
## Verification

| Flow | Walked on          | Result |
| ---- | ------------------ | ------ |
| cli  | sandbox, fake keys | pass   |
| mcp  | sandbox, mcp serve | pass   |

### cli

- `post show --post demo --json` on a post with a transcript → exit 0, `next.cli` is `beat plan --post demo`. pass
- `image generate --post demo --dry-run` → estimate 0.12 USD, no `budget.stoppedBy`. pass

### mcp

- `tools/call post_show {"post":"demo"}` → the same `next` as the CLI. pass

### Checks

- `pnpm check`, `pnpm check-types`, `pnpm test` and `pnpm check-links`, on the branch rebased on `main`.
```

- **One table row per flow walked.** `Walked on`: `sandbox, fake keys`, `sandbox, mcp serve`, or `in memory, test helpers`. `Result`: `pass`, `fail` or `not walked`.
- **One `### <flow>` per row,** one line per step: what you did → what you saw, then `pass`, `fail` or `not walked: <reason>`.
- **`### Checks`** always last: only the commands you ran.
- **With no flow:** `No flow: <reason>` under the heading, then `### Checks`.
- **No user content and no brand names** ([rules 2 and 3](../../../AGENTS.md#rules)): use slugs like `demo`.

## 6. Leave nothing running

Stop the `mcp serve` you started, and only that one: `kill "$(cat "$SANDBOX/mcp.pid")"`. A pattern for `pkill` would also stop other sessions' servers. Stop the fakes with `.agents/skills/verify/scripts/fake-services.sh stop`, which stops only the ones it started. Then delete `$SANDBOX`.
