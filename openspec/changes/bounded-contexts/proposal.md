# Bounded contexts, one package each

Builds on: signed-review, review-page-layout, creative-modes

## Why

The code is split by layer (domain, usecases, providers, apps), but within each layer everything imports everything. In 19 pairs of business areas, each area imports the other. post.json's schema pulls in parts from render, images, review and publishing, and those areas import the post back. `direction.ts` is imported 55 times by five areas, and the shared plumbing reaches into review, render and spending. The browser page even runs `usecases` code in the browser (`usd` from `usecases/money`) and takes its reply types from the use-case layer.

That makes every change reach further than it should, and nothing stops it from getting worse. Splitting by business area (bounded context), with each area's rules, use cases and adapters kept together and their dependencies running one way, gives each area a clear owner and a public face. It also lets the review page and its server share one typed contract instead of trusting `as` casts.

## What Changes

- **Phase 0 — untangle in place.** Before any package moves, the 19 two-way pairs are broken inside today's packages, each with a lint check that tags files by context and rejects cycles. This includes:
  - splitting `direction.ts` into each context's numbers;
  - moving the parts that every context touches down (who decided, `Via`; the images lock; `nextOf`);
  - removing the kernel's imports of review, render, posts, story, spending, images and brand.
- **Phase 1 — one package per context, bottom-up, one PR each.** The order is:
  - `kernel` (plumbing only), then `manifest` (the shared kernel: the post.json schema with every sub-schema, its store and history);
  - then `review-contract`;
  - then `brand`, `spending`, `posts`, `story`, `audio`, `images`, `media` (adapters shared by audio, images and render: ffmpeg, the FAL queue), `render`, `publishing` and `review`;
  - then `app`: the operation registry and providers layer that both the CLI and MCP mount, plus `doctor` and the update check.
  - Each context package has `domain/`, `application/` and `infra/` folders. Its package.json `exports` only `index.ts`, so its internals can't be imported, and pnpm's strict dependencies refuse imports it doesn't declare.
- **The one `Context` object becomes Effect services**, so each context asks for what it needs, such as paths, clock, decider and brand look, and the kernel holds no business types.
- **The review page and its server share `review-contract`:** the type of every answer and event, by method and address, and the schema of everything the page sends. A side that doesn't fit it fails the type check (decision 6).
  - The page takes only types from it, so none of it is in the page, and the build refuses a page that runs any of the workspace's code.
  - The page stops importing `usecases`.
- **`pnpm check` enforces the boundaries:** no cycles between packages, no dependency on a package above, and no import of another context's internals.
- **When every context has moved, `packages/domain`, `packages/usecases` and `packages/providers` are removed.** `app` composes the contexts, and `apps/cli`, `apps/mcp` and `apps/review-page` keep only their transport.
- No command, MCP tool, file format, exit code or output changes, except that the review page no longer takes an answer cut off half way as a recorded decision, and, in a worktree only, commands that stop with exit 2 when the sandbox can't be sure it blocks every paid service.

Out of scope:
- Changing any behaviour or output beyond that.
- New features, and reorganising tests beyond moving them with their modules.
- Renaming commands or MCP tools.
- Changing post.json's format or its `manifestVersion`.
- Splitting `apps/cli`'s command wiring by context.

## Capabilities

### New Capabilities

- `code-boundaries`: how the repository's packages may depend on one another (contexts, layers, public faces), and how `pnpm check` rejects code that breaks those rules.

### Modified Capabilities

- `review-decisions`: the review page and `review serve` share one typed contract, and an answer cut off half way counts as no answer.
- `dev-worktrees`: the worktree sandbox finds paid services and keys in every package, not only `packages/providers`, and refuses to run a command when it can't be sure it found them all.

## Impact

- **Code:** every file under `packages/` moves, and `apps/cli`, `apps/mcp` and `apps/review-page` change their imports. Fourteen new workspace packages replace three: kernel, manifest, review-contract, brand, spending, posts, story, audio, images, media, render, publishing, review and app. Tests move with their modules, and each package keeps its `src/test/` helpers.
- **Build:**
  - `pnpm-workspace.yaml` lists the new packages, and `flake.nix`'s `pnpmDeps` hash changes.
  - The Nix package's file filters and the Bun-compiled binary must keep working at every step.
  - The page bundle keeps its size: the contract leaves nothing in it.
- **Docs:** `docs/architecture.md`, `AGENTS.md`'s table and how-to-work rules, `CONTRIBUTING.md`, and skills that name source paths all change.
- **Open work:** every open branch that touches `packages/` conflicts with each step. The open changes `fal-safety-flag` and `renderer-text-layers` have unfinished tasks and should land before Phase 0 if possible.
- **Unchanged:** spending, the user's decisions and keys keep their behaviour. Phase 0 moves `Via` and the decider without changing what they check.
