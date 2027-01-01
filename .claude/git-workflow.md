---
platform: github
default-branch: main
attribution: none
types: [cicd, ai]
commits: one
scopes:
  apps/cli: cli
  apps/mcp: mcp
  packages/kernel: kernel
  packages/manifest: manifest
  packages/review-contract: review-contract
  packages/domain: domain
  packages/usecases: usecases
  packages/providers: providers
  packages/tsconfig: tsconfig

gates:
  install: pnpm install
  typecheck: pnpm check-types
  lint: pnpm check
  test: pnpm test
  links: pnpm check-links
  openspec: openspec validate --all --strict

ci:
  checked-bases: [main]

worktrees:
  supported: true
  create: git worktree add -b <branch> .claude/worktrees/<branch> origin/main
  provision: sh scripts/worktree-hook.sh session-start

roles:
  verify: verify
  code-review: code-review
  readability: readability-improver:readability-improver
  security: security-review

blast-radius:
  - Spending (packages/providers/, the ledger, money and caps, the paid operations) - say whether a run can now cost more, reserve twice, or skip its dry run.
  - The user's decisions (inputs.ts, context.ts, script approve, post review) - say whether an agent's shell or MCP could now get past the terminal check.
  - Keys and the Keychain - say whether a key could now be printed, logged, or read when it was unset.
  - Releases and dependencies (.github/, bin/, flake.nix, the lockfile, the CLI version) - say what changes for someone who installs the next release.
  - Agent rules and verification (AGENTS.md, .agents/, .claude/, scripts/verify-flows.ts, scripts/check-verification.ts) - say what agents now do differently, or what verification no longer catches.
  - The worktree sandbox (scripts/dev-sandbox.sh, scripts/worktree-hook.sh, the hooks in .claude/settings.json) - say whether branch code in a worktree could now reach real posts, keys or paid providers.
---

Settings for the `commit` and `pr` skills. Formatting runs in the lefthook pre-commit hook, so no formatter is listed. Changes under `openspec/` are `docs` with the scope `openspec`.

A change lands as one commit: its code, tests, skills and docs together, and a fix during review amends it. The only separate commit is `docs(openspec): archive <change>`, made on main after the merge.

`worktrees` points `plan-ship` at the same layout as [docs/worktrees.md](../docs/worktrees.md): a worktree under `.claude/worktrees/`, then the session-start hook installs its packages. Without it, `plan-ship` would take `scripts/worktree-hook.sh` for a command that makes worktrees.

Run every gate inside `nix develop`. There is no build gate: the release binary is compiled with Bun in CI and smoke-tested there.

The `verify` skill writes the PR's `## Verification` section. Spending commands only run with `--dry-run` or against its dead provider ports, and `script approve` and `post review` stay the user's ([AGENTS.md rule 5](../AGENTS.md#rules)).
