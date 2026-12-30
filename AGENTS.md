# AGENTS.md

Rules for people and AI agents who work in this repository. Claude Code, Codex and OpenCode read this file. Don't add a `CLAUDE.md`: Claude Code would stop loading this one. For what shorts-studio is, see [README.md](README.md).

## Where things are

| Topic                                               | Source                                                                                                                                                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands, flags and outputs                         | `bin/shorts-studio --help`, `bin/shorts-studio schema show`, or MCP `tools/list`                                                                      |
| Architecture, data model, exit codes, key decisions | [docs/architecture.md](docs/architecture.md)                                                                                                          |
| Behaviour today (specs) and planned changes         | [openspec/](openspec/)                                                                                                                                |
| Every number for pacing, motion and captions        | Each context's `numbers.ts`, mostly [story's](packages/domain/src/story/numbers.ts) and [render's](packages/domain/src/render/numbers.ts)             |
| The evidence behind those numbers                   | [docs/research/](docs/research/README.md)                                                                                                             |
| Providers, keys and costs                           | [docs/providers.md](docs/providers.md)                                                                                                                |
| Installing, keys, Claude Code, Codex, OpenCode      | [docs/getting-started.md](docs/getting-started.md)                                                                                                    |
| Several changes at once, one worktree each          | [docs/worktrees.md](docs/worktrees.md)                                                                                                                |
| Getting a change in, releasing                      | [CONTRIBUTING.md](CONTRIBUTING.md), [changelog/](changelog/README.md), [CHANGELOG.md](CHANGELOG.md), [release](.agents/skills/release/SKILL.md) skill |
| What a review looks for                             | [REVIEW.md](REVIEW.md)                                                                                                                                |
| Vendored Effect source                              | [docs/vendors/README.md](docs/vendors/README.md)                                                                                                      |
| The daily loop; directing beats                     | [make-shorts](.agents/skills/make-shorts/SKILL.md), [story-direction](.agents/skills/story-direction/SKILL.md) skills                                 |

## Setup

Run `nix develop` (or direnv with `.envrc`), then `pnpm install` and `bin/shorts-studio doctor`. Run `doctor` before you decide something is broken. A missing key, or an FFmpeg without libass, fails in ways that look like bugs.

## How to work

- **Design for someone who only chats with an AI agent.** Most people use shorts-studio that way: the agent follows each answer's `nextSteps`, and the person may have no terminal and won't edit JSON. So a command says what to do next as a call the agent can make over MCP, and leaves to the user only what is theirs: a decision, a payment, a file only they have. Try each change over MCP with nothing but the tools, wrong inputs included, such as a pasted link where a file goes.
- **Behaviour changes start in OpenSpec.** `openspec/specs/` is how the system behaves today. `openspec/changes/` is pending work. Start a change before you write code: `openspec-new-change`, then `openspec-continue-change` for each planning artifact, or `openspec-ff-change` to write them all at once. Keep `openspec validate --all --strict` passing. Check the work with `openspec-verify-change`, and archive the change once it ships.
- **Code is written in worktrees,** one per change ([docs/worktrees.md](docs/worktrees.md)). The main checkout is for daily use, merges, archives and releases. In a worktree, run `bin/shorts-studio` (or `pnpm cli`), never `node apps/cli/src/main.ts`: only they use the sandbox that keeps your posts and keys out of reach. When `node --version` isn't 26, prefix commands with `nix develop -c`.
- **Tests** sit next to the module they test (`beats.ts` and `beats.test.ts`) and follow the `test-bdd` skill: `should …` names and `// GIVEN / WHEN / THEN` comments. Use cases get in-memory fake ports; providers are tested against a local fake of their service. Shared helpers (test context, fakes, contracts, fake services) live in each package's `src/test/`, which production code can't import (a biome rule) and the Nix package leaves out. Anything that needs ffmpeg, the network or a paid API goes in `*.integration.test.ts` and runs only on request (`pnpm test:integration`). `pnpm test packages/domain` runs one folder's tests. Test files share their worker processes ([vitest.config.ts](vitest.config.ts)): a file leaves no global state behind, and a shared helper has no `afterAll` of its own.
- **Every new source file** under `packages/*/src` or `apps/*/src` belongs to a bounded context: add it to [contexts.json](contexts.json), or put it in a folder already mapped there. It may import only from the contexts its own context depends on. `pnpm check` fails otherwise ([architecture](docs/architecture.md#system-overview)).
- **A new operation** goes in `packages/usecases/src/operations/` and its `index.ts`. It then appears on both the CLI and MCP, and the parity test checks both.
- **A new provider** goes in `packages/providers/src/`, implementing a port its context declares in `packages/usecases/src/<context>/ports.ts`, plus one line in `providers/src/index.ts`. Its test file runs that port's shared contract (`imageMakerContract`, `transcriberContract`) against a local fake of the service. Layers point inward: apps → providers → usecases → domain → manifest → kernel ([architecture](docs/architecture.md#system-overview)).
- **Checks before pushing:** `pnpm check && pnpm check-types && pnpm test && pnpm check-links`. After you change the Post, Config or Brand schema, run `pnpm schemas`. After you change `pnpm-lock.yaml`, update the `pnpmDeps` hash in `flake.nix` (`nix build` prints it).
- **Before a commit or PR that changes behaviour,** use the change with the [verify](.agents/skills/verify/SKILL.md) skill: it runs the CLI and MCP in a sandbox and writes the PR's `## Verification` section. The `pr` skill runs it through the `verify` role in `.claude/git-workflow.md`; with `/ship`, which follows no such config, run it yourself before pushing.
- **A change users will notice** says so in a file of its own, `changelog/<change>.md` ([format](changelog/README.md)), never in CHANGELOG.md: the release gathers the files.
- **Commits** follow the `commit` skill, with the settings in `.claude/git-workflow.md`. The whole body is in the past tense, not only each bullet's first verb. Show the preview and wait for the user's OK before committing.
- **Before committing a larger change,** review it with [REVIEW.md](REVIEW.md). For a large or risky one, use two reviewers that don't see each other's findings: on #72, two found mostly different mistakes. Confirm each finding in the code before acting on it. Use Effect where it fits, and check its API in the installed `.d.ts`. Comments explain why, in a line or two. Run the `readability-improver` agent over the changed code.
- **File headers in TypeScript and JavaScript,** the comment before a file's imports, are `//` lines. `/** */` JSDoc stays for exports, fields and functions. `pnpm check` enforces it. Other files keep their language's own comments (`#` in shell, YAML and Nix).

## Rules

1. **No secrets in git.** Key names live in [.env.example](.env.example). Key values live in the environment or the macOS Keychain. Never print or log them.
2. **No user content in git.** Posts, media, `brand.json` and the ledger live under `SHORTS_POSTS_DIR` / `SHORTS_DATA_DIR`.
3. **Brand-neutral.** No product, client or brand names in code, docs or samples.
4. **One place per fact.** Link to it instead of repeating it. The table above says where each thing lives.
5. **The user decides.** Approving a script (`script approve`), a draft (`post review`), attempts and carousels needs the user's own terminal, or their Touch ID, Mac password or passkey on the review page (`review serve`, which an agent may start). Never run them for the user, never confirm on the page for them, and never run `review passkey add`. Run spending commands with `--dry-run` first and show the estimate. The repo's agent settings ask before each paid call. Never raise spending caps unless the user asks.
6. **Effect where it fits.** The repo uses `effect@4.2.2` (`effect/cli`, `effect/ai`). Outside services are ports (Effect services) with one layer per provider. Failures are one `ShortsError` with a tagged `reason`. Child processes use `spawn` with `stopWhenAborted`. Check every API against `node_modules/effect/dist/**/*.d.ts` or [docs/vendors/effect](docs/vendors/README.md), never from memory. Why: [key decisions](docs/architecture.md#key-decisions).

## Skills

Edit skills only in `.agents/skills/`, where Codex reads them. Then run `pnpm skills:sync`. `.claude/skills/` is a copy for Claude Code, and so is `apps/mcp/src/skills.generated.ts`, the `make-shorts`, `story-direction` and `storyteller` skills the MCP server publishes; the pre-commit hook refuses a commit where they differ. Links that leave those three skills are full GitHub addresses, since MCP clients read them without the repository. `openspec update` generates the `openspec` router and `openspec-*` skills, so don't edit them by hand; it writes links into `.claude/skills/`, so run `pnpm skills:sync` after it to turn them back into copies. `commit`, `pr`, `test-bdd`, `plan-ship` and the `readability-improver` agent come from the `guillempuche/ai-standards` plugin marketplace ([setup per tool](docs/getting-started.md#agents)).
