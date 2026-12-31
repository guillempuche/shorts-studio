# Tasks

Each numbered group is one pull request. Every group ends green on `pnpm check && pnpm check-types && pnpm test && pnpm check-links`, `openspec validate --all --strict` and `nix build`, and is walked with the verify skill when it touches a command's code path. Each group updates the docs that name the paths it moves (`docs/architecture.md`, `AGENTS.md`, `CONTRIBUTING.md`, the skills, then `pnpm skills:sync`).

Before its commit, each group's diff also gets an Effect review against the installed `effect` (the lockfile's version), citing its source by file:line. The review:

- looks for helpers Effect already has, Schema for every outside input, and `Effect.gen` or `Effect.fn` where they read better;
- reads every effect release since the installed one and recommends a version bump only as its own step;
- flags each unstable API.

It applies the clear wins, and its judgment calls and rejected options go in the PR's review guide.

## 1. Before Phase 0

- [x] 1.1 List the open branches and OpenSpec changes that touch `packages/`, and agree with the user which land first (`fal-safety-flag`, `renderer-text-layers`). Done when the list and the order are recorded in this change's design under Risks.

## 2. Phase 0: the boundaries check

- [x] 2.1 Add `contexts.json`, mapping every non-test file of `packages/` and `apps/` to a context (kernel, manifest, brand, spending, posts, story, audio, images, media, render, publishing, review, app). Add `scripts/check-boundaries.ts`, which builds the import graph and fails on a cycle or an upward edge between contexts, except a listed set of known pairs. Run it from `pnpm check`. Verified by its own tests: a fixture with a cycle fails and names both contexts and one import; a fixture within the order passes; an unmapped file fails, naming it.
- [x] 2.2 Record today's crossings as the known list, one direction each, so the check passes on `main`. Verified by `pnpm check` passing, and by removing one entry making it fail.

## 3. Phase 0: split direction.ts

- [x] 3.1 Split `packages/domain/src/direction.ts` into per-context number files (story, render, images, audio, publishing) and a `manifest` file for the numbers the schema needs (`frameOf`, moments, motion types). Rewrite the imports. Verified by `pnpm check-types` and `pnpm test` with no test changes beyond imports, and by `check-boundaries` dropping the crossings the numbers caused from the known list.
- [x] 3.2 Point `AGENTS.md`'s "every number" row and the story-direction skill at the new number files. Verified by `pnpm check-links` and `pnpm skills:sync`, with the pre-commit hook passing.

## 4. Phase 0: post.json's schema and shared post functions

- [x] 4.1 Move every post.json sub-schema to one `manifest` folder in `packages/domain`:
  - copy, AI label, decisions and `Via`, review notes, carousel, covers, clips, characters, worlds, safety flags, stats, caption edits, origin, mode;
  - `Post` composes them from there.
  - Verified by `pnpm schemas` producing the same `schemas/post.schema.json` (no diff), and by `check-boundaries` dropping the posts↔* pairs that ran through `post.ts`.
- [x] 4.2 Turn freshness into contributed checks (the user's choice on 2026-12-13):
  - `manifest` declares a `Freshness` Effect service: an output's fingerprint, and whether it's out of date and why.
  - Each context implements the check for its own outputs: images for image fingerprints, audio for the voice-over and music, render for the draft, covers and slides. `app` merges them into one layer.
  - `stageOf` and `nextOf` stay pure functions of a post in `manifest`, and ask the service.
  - `withImagesLock` and `TRANSCRIPT_FILE` move to `manifest` beside the store.
  - Verified by `pnpm test` with no change in what any command reports as stale or next, and by `check-boundaries` dropping every `manifest -> *` crossing through freshness.

## 5. Phase 0: Context services and ports per context

- [x] 5.1 Replace `Context`'s business fields with Effect services, each provided by the CLI and MCP setup: `Decider` (interface in kernel; the review page's decider and the terminal check implement it), `BrandLook`, `ModelSettings`, `WorldDefaults` and `BrandProfile`. Verified by:
  - the existing `requireUser` and decider tests passing unchanged in behaviour (an agent's shell is still refused; the page's signed decider still works);
  - `pnpm test`;
  - `check-boundaries` dropping kernel→review, kernel→render, kernel→spending, kernel→images and kernel→brand.
- [x] 5.2 Split `usecases/src/ports.ts` so each context declares its ports in its own folder, leaving `Check`, `ProviderInfo` and `OwnModels` in kernel. Make `plain-words` take its story type as a parameter, and `slots` use a kernel post-path function. Verified by `check-boundaries` allowing no kernel→* edges, and by the providers' contract tests passing.

## 6. Phase 0: the remaining pairs

- [x] 6.1 Move the `attempt` operation's code to render's folders, and break images↔render, render↔review and render↔publishing as the design's table says. Verified by `check-boundaries` with an empty known-pairs set, and by `pnpm test`. Done but for the review page's two pairs (`page -> review`, `page -> spending`), which 8.3 removes.
- [x] 6.2 Walk the cli and mcp flows with the verify skill (`pnpm verify:flows`): post show, image generate `--dry-run`, draft render, review serve and review wait. Verified by the PR's `## Verification` section.

## 7. Phase 1: kernel and manifest packages

- [x] 7.1 Create `packages/kernel` with `src/{domain,application,infra}`, an `exports`-only `index.ts`, and `src/test`. `git mv` the kernel files and rewrite imports with `scripts/move-imports.ts`. Add the package to `pnpm-workspace.yaml`, refresh `flake.nix`'s `pnpmDeps`, and make `check-boundaries` read package dependencies as well as the file map. Verified by `nix build`, by CI's binary smoke test, and by an import of a kernel internal from another package failing to resolve.
- [x] 7.2 Create `packages/manifest` the same way, from the manifest folders. Verified as in 7.1, plus `pnpm schemas` showing no diff.

## 8. Phase 1: review-contract and the page on HttpApi

- [ ] 8.1 Create `packages/review-contract`, holding the `HttpApi` of the review page:
  - the posts, checks, notes, deciding and events groups, plus the files group as raw endpoints;
  - schemas for each answer, built from manifest's schemas;
  - the report error schema and the `Choices` schema;
  - an entry with only the schemas in the kernel's and the manifest's packages, which the contract imports, since their indexes also export code that reads files.
  - Verified by contract tests that encode today's answers from the routes fixtures and decode them back unchanged, and by a browser bundle of the contract with no `node:` import.
- [ ] 8.2 Serve the routes with `HttpApiBuilder`. The guard becomes an `HttpApiMiddleware`, and draft and pictures use raw handlers. Verified by `routes.test.ts` passing with the same statuses, headers and bodies, including the CSP, the 421/404/403 refusals and byte ranges.
- [ ] 8.3 Move the page's `api.ts` and `posts.ts` to `HttpApiClient` on `FetchHttpClient`, with the change stream as typed SSE and an exponential retry capped at 5 s. Decode stored choices with `Choices`. Move `usd` to spending's domain, re-exported by the contract. Remove the page's `usecases` dependency. Verified by:
  - `model.test.ts` and new page tests: a reply missing a field shows the reload message naming it, and the confirm bar is disabled; stored choices that don't fit start empty; a dropped stream reloads every post once;
  - `apps/review-page/build.test.ts` checking the bundle's packages are only React, Base UI, effect and the contract.
- [ ] 8.4 Walk the page flow with the verify skill (`references/page.md`): cards, notes, the confirm dialog, no CSP violation, axe, and a reload after `review serve` restarts. Then a stale-tab check: serve a reply missing a field, and see the message. Verified by the PR's `## Verification` section.

## 9. Phase 1: brand, spending and posts

- [ ] 9.1 Create `packages/brand`. Verified by `nix build`, `pnpm test`, and `brand list` and `budget show --by brand` walked in the sandbox.
- [ ] 9.2 Create `packages/spending` (ledger, caps, money, prices, models, paid requests). Verified by the ledger tests, and `budget show` plus an `image generate --dry-run` estimate walked in the sandbox.
- [ ] 9.3 Create `packages/posts` (post create, show, list, fork, report, note export, lifecycle). Verified by `pnpm test`, and `post create`, `post show --json` and `post fork` walked in the sandbox.

## 10. Phase 1: story, audio, images and media

- [ ] 10.1 Create `packages/story`. Verified by `pnpm test`, and by `beat plan`, `script set` and `caption fix` walked in the sandbox.
- [x] 10.2 Before any provider moves, make the sandbox find paid services and keys in every package. `scripts/dev-sandbox.sh` reads only `packages/providers/src/*.ts`, and the test that guards it counts in that same folder. So once a provider moves out, a worktree would reach the real service with the real key and spend the user's money, while the test still passes.
  - The script and its test read each package's whole `src`, folders inside it included, without test files; `fake-services.sh` finds each provider's fake server wherever it is.
  - Verified by a test with a paid service declared in another package's `src/infra`, whose address and key the sandbox replaces, and by `doctor` in a worktree showing every paid provider at the dead port.
- [ ] 10.3 Create `packages/media` (ffmpeg media tools, process helpers, the FAL queue), `infra` only. Add its `infra` folder to the `provider` flow in `scripts/verify-flows.ts`, not only to `cli`: that file's test passes with either. Verified by the providers' contract tests and the integration tests (`pnpm test:integration`) that need ffmpeg.
- [ ] 10.4 Create `packages/audio`. Add its `infra` folder to the `provider` flow in `scripts/verify-flows.ts`, not only to `cli`: that file's test passes with either. Verified by `pnpm test`, and `source import` plus `audio transcribe` against the fakes walked in the sandbox.
- [ ] 10.5 Create `packages/images`. Add its `infra` folder to the `provider` flow in `scripts/verify-flows.ts`, not only to `cli`: that file's test passes with either. Verified by `pnpm test`, and `image generate` against the fakes walked in the sandbox.

## 11. Phase 1: render and publishing

- [ ] 11.1 Create `packages/render`, holding the `attempt` operation. Verified by `pnpm test`, `draft render` with frames looked at, and `capcut export` walked in the sandbox.
- [ ] 11.2 Create `packages/publishing`. Verified by `pnpm test`, and `copy set` plus `outbox` walked in the sandbox.

## 12. Phase 1: review, app and removing the layer packages

- [ ] 12.1 Create `packages/review` (inbox, page server logic, apply, notes, passkeys, signatures, review wait, notifier). Verified by `pnpm test` and the page flow walked again.
- [ ] 12.2 Create `packages/app`, holding the registry, the providers layer, `doctor` and the update check. `apps/cli` and `apps/mcp` keep only their transport. Verified by the CLI–MCP parity test, `doctor`, and the binary smoke test.
- [ ] 12.3 Remove `packages/domain`, `packages/usecases` and `packages/providers` and the move codemod. Make `check-boundaries` read only packages. Verified by `nix build`, CI on every OS, and `pnpm verify:flows` with every flow walked.
- [ ] 12.4 Rewrite `docs/architecture.md`'s system overview as the context map, with `AGENTS.md`'s table and rules and `CONTRIBUTING.md`, including where a new operation and a new provider go. Verified by `pnpm check-links`, and by the docs naming no removed path (`rg 'packages/(domain|usecases|providers)'` finds nothing outside the changelog and archive).

## Workflow follow-up

- Archive this change once group 12 ships, syncing `code-boundaries` and the `review-decisions` delta.
