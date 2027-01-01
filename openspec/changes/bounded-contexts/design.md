# Design

## Context

See proposal.md for why. Today: `packages/domain` (pure rules, already browser-safe, no `node:` imports), `packages/usecases` (operations, ports, the store, the review page's server logic), `packages/providers` (adapters) and `apps/{cli,mcp,review-page}`. Every file was assigned to a context, and imports were counted between contexts (December 2026, at `0a631c922`). Findings:

- **19 two-way pairs of contexts.** posts↔render (20 imports one way, 52 back), posts↔images (18/40), story↔render (5/42), render↔review (3/16), images↔review (2/8) and 14 smaller ones.
- **`domain/post.ts` composes sub-schemas from 8 contexts**, and 5 of those import `Post` back.
- **`domain/direction.ts`** holds the numbers of story, render, images, audio and publishing (55 imports).
- **The plumbing imports business types.** `usecases/context.ts` imports the review decider, the brand look, model settings and world names, and `usecases/ports.ts` names types from six contexts.
- **Imported almost everywhere:** `operations/post.ts` (`nextOf`) by 33 files, and `review-page/decider.ts` (`viaOf`) by 10.
- **The page's imports:** it imports `usecases` types, and one runtime function, `usd`.
- **Three files fit no context:** brand profiles, the update check, and `doctor`.

## Goals / Non-Goals

**Goals:**

- Dependencies run one way at every step, and the final graph has no cycle.
- Every PR keeps the CLI, MCP and the binary working, with tests and gates green.
- Behaviour stays the same everywhere except the review page's handling of a reply it can't decode.

**Non-Goals:**

- Rewriting operations' logic.
- Changing post.json's format.
- Splitting `apps/cli`'s command tree by context.
- Converting the plumbing part of `Context` (paths, clock, log, terminal, machine) into separate services; see Decision 5.

## Decisions

### 1. The map: two bottom packages, nine contexts, one composition package

```
apps/cli   apps/mcp   apps/review-page
     \        /              |
      app  ───────────► review-contract
       |                     |
 review ─► publishing ─► render ─► images ─┐
                           │  └──► audio ──┤
                           └──────────────►┴─► story ─► posts ─► spending ─► brand ─┐
 media (ffmpeg, FAL queue, processes) ◄── audio, images, render                      │
                                                                                     ▼
                                                     manifest (post.json shared kernel)
                                                                                     ▼
                                                     kernel (plumbing)
```

| Package           | Holds                                                                                                                                                                                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kernel`          | Errors, the plumbing `Context`, files, locks, days, `closest`, tool lookup, processes, keys                                                                                                                                                                                                           |
| `manifest`        | The whole post.json schema (every sub-schema, today in 15 domain files), the store (`readPost`, `updatePost`), history, `stageOf`, freshness, `nextOf`, `Via`/decisions, `withImagesLock`: pure functions of a post, or locks on it. Also the operation shape and registry types, slots, plain words. |
| `review-contract` | The types of what the review page and its server say to each other, and the schemas of what the page sends. The page takes only its types.                                                                                                                                                            |
| `brand`           | Brand profiles and brand files                                                                                                                                                                                                                                                                        |
| `spending`        | Ledger, caps, money, prices, models, paid requests                                                                                                                                                                                                                                                    |
| `posts`           | Post create, show, list, fork, report, note export and lifecycle                                                                                                                                                                                                                                      |
| `story`           | Script, beats, rhythm, spoken words, caption text, story numbers                                                                                                                                                                                                                                      |
| `audio`           | Source import and download, voice, music, transcription                                                                                                                                                                                                                                               |
| `images`          | Prompts, worlds, characters, image attempts, image looks                                                                                                                                                                                                                                              |
| `media`           | Adapters shared by audio, images and render: ffmpeg's media tools, the FAL queue, process helpers                                                                                                                                                                                                     |
| `render`          | Draft, captions burn-in, fonts, layouts, looks, previews, covers, carousels, clips, CapCut; the `attempt` operation (it spans image, audio and clip attempts, and render is the highest context it needs)                                                                                             |
| `publishing`      | Copy, outbox, platform lengths, stats                                                                                                                                                                                                                                                                 |
| `review`          | Inbox, page server logic, decisions applied, notes, passkeys, signatures, `review wait`, the notifier                                                                                                                                                                                                 |
| `app`             | The registry that both the CLI and MCP mount (it composes every context's operations), the providers layer, `doctor`, the update check. Shared by `apps/cli` and `apps/mcp`, which keep only their transport.                                                                                         |

**Why `app` is a package:** the operation registry and the providers layer are today in `usecases` and `providers`, and both apps need them. The parity test (one operation, both surfaces) needs one registry. Putting it in `apps/cli` would make `apps/mcp` depend on the CLI app. This is how "release and setup stay in the apps" is carried out.

**Order between contexts:** brand < spending < posts < story < audio, images < render < publishing < review. Publishing sits below review, because review imports publishing twice and publishing never imports review.

### 2. Breaking each two-way pair (Phase 0, in place)

- **posts ↔ every context through post.ts:** All post.json sub-schemas move to `manifest` (decision 1). Contexts keep their behaviour and numbers.

  Done in group 4.1: the schema part of ten mixed files moved into `packages/domain/src/manifest/` (`characters.ts`, `world.ts`, `safety-flag.ts`, `caption-edits.ts`, `carousel.ts`, `clip.ts`, `copy.ts`, `cover.ts`, `stats.ts`, `brand-name.ts`, `looks.ts` and `beat-media.ts`). The rules that use those schemas stayed in their own files. `decision.ts`, `review-notes.ts`, `origin.ts` and `mode.ts` were already manifest's and stay where they are until Phase 1. Known crossings: 34 → 30.
- **story ↔ render, images, audio, publishing through direction.ts:** split `direction.ts` into each context's `numbers.ts` under `packages/domain/src/`. Done in group 3:
  - `manifest`: moments, motion types, `FRAME`, `frameOf`, `framesOf`.
  - `story`: beat lengths, motion by moment, caption limits, the hook's layout and limits, `SPEECH` (a voice's pace) and `BEATS_PER_CUT`.
  - `images`: `IMAGE_SIZE` and a world's grade, grain, glow, cut and motion speed.
  - `render`: motion curves, the draft's look, caption layout, text motion, previews, the brand look's defaults, slides, covers and clips.
  - `audio`: `VOICE` and `MUSIC` loudness.
  - `publishing`: `PLATFORM_LENGTH`.

  `VOICE` and `MUSIC` were split by field, so story keeps pace and audio keeps loudness. `captions.ts`, which writes ASS subtitles from the brand look, is render.

  This removes only the numbers' share of these pairs. The rest comes from operations: `beat set` and `script set` work on images' prompts, characters and worlds, and on render's clips, and `caption-edits.ts` uses `captions.ts`. That share is undone where those operations move.
- **story, images, render ↔ review through decider/`viaOf`:** `Via` and the decision schema are already post.json fields, so they go to `manifest`. Checking who decides (`requireUser`, the page decider) becomes a `Decider` service, defined in `kernel` and implemented by `review` and the app.
- **images ↔ audio through `withImagesLock`:** Goes to `manifest`, beside the post's other locks.
- **images ↔ render through `attempt`:** The `attempt` operation moves to `render`, which already depends on images and audio.
- **render ↔ publishing through cover→copy and carousel→ai-parts:** `PostCopy` and `AiLabel` are post.json fields, so they go to `manifest`. Publishing then depends on render one way only.
- **render ↔ review through carousel→decision and review-notes→carousel/preview:** The decision and the notes are post.json fields, so they go to `manifest`.
- **story ↔ audio through `TRANSCRIPT_FILE`:** It's a post-folder file name, so it goes to `manifest`.
- **kernel → business:** `context.ts`'s business fields leave (decision 5). `ports.ts` splits so each context declares its own ports, and the kernel keeps only `Check`, `ProviderInfo` and `OwnModels`. `plain-words.ts` takes its one type from story as a parameter. `slots.ts`'s post-store import becomes a post-path function in kernel.
- **freshness → models (type-only):** Freshness compares stored fingerprints. The model type it needs moves to `manifest` with the other post.json fields.

Phase 0 adds `scripts/check-boundaries.ts`, run by `pnpm check`. It reads `contexts.json`, which maps every source file or folder to a context and says which contexts each context may depend on, directly or through others. It parses each file's imports, both relative and `@shorts-studio/<package>/<path>`, and fails on:

- an import into a context its own context may not reach;
- a file that belongs to no context;
- a cycle in the allowed dependencies;
- a known crossing that no longer happens.

Known crossings are listed one direction each (`story -> render`), which is finer than pairs: undoing one direction of a pair shows on its own. Each Phase 0 PR removes entries, until none are left. In Phase 1, package boundaries take over the same checks, and the script keeps only the layer check.

### 3. Package shape and enforcement

Each context package has `src/domain/`, `src/application/` (operations, ports, use cases), `src/infra/` (adapters) and `src/index.ts`, plus `src/test/` for its shared fakes.

- **Public face:** its package.json has `"exports": { ".": "./src/index.ts" }`, plus `"./test": "./src/test/index.ts"` for other packages' tests. Any other path fails to resolve.
- **Declared dependencies:** pnpm's isolated node_modules refuses packages a package doesn't declare.
- **The check:** `check-boundaries.ts` reads every package.json and fails on cycles and on any dependency against the order of decision 1.
- **Tests:** the biome rule that keeps `src/test/` out of production code applies per package, unchanged.

Alternative considered: dependency-cruiser. It's a new dependency that does what pnpm and package exports already enforce. The repository prefers small scripts, like `check-links.ts`.

### 4. `media` holds the shared adapters

ffmpeg implements `MediaTools` (mostly audio) and the renderer (render). The FAL queue serves both images and clips. Splitting them would copy process handling and queue resumption. `media` holds `infra` only: no operations, no domain rules. Each context declares its own port and `media` implements it.

### 5. `Context`: business fields become services, plumbing stays one value

`Context`'s business fields become Effect services owned by their contexts and provided by `app`:

| Field          | Becomes         | Owned by                                    |
| -------------- | --------------- | ------------------------------------------- |
| `decider`      | `Decider`       | `kernel` interface, `review` implementation |
| `look`         | `BrandLook`     | `render`                                    |
| model settings | `ModelSettings` | `spending`                                  |
| world defaults | `WorldDefaults` | `images`                                    |
| brand profile  | `BrandProfile`  | `brand`                                     |

The rest (paths, clock, log, config text, interactive and agent shell, machine id, process start, memory, cores, secrets) stays one plumbing value in `kernel`. Every operation uses most of it, so splitting it would add a dozen services to every signature and change nothing about the boundaries.

Alternative considered: converting all of `Context` into services. It touches about 200 files a second time, for no gain in boundaries.

### 6. `review-contract`: types both sides are checked against, none of it in the page

`packages/review-contract` holds:

- **`Answers` and `Bodies`,** keyed by method and address (`"GET /api/posts/:slug"`), so an address can't be paired with another's type. The server's `jsonRoute` and the page's `getJson` and `send` read their types from them. A missing or mistyped field, an unknown address or a route that answers nothing doesn't compile. An optional field misspelt on the server can, except where the answer is written with `satisfies`.
- **`Events`,** the change stream's events by name.
- **The schemas of what the page sends:** the batch, its confirmation and the two notes. The server decodes them as before.

The page imports the contract for its types alone, so the bundle holds none of it. `build.ts` refuses a page that runs any workspace code, naming the file and what it imports. Dollar amounts arrive as words (`cost: "$0.01"`), as moments and motion do, so the page no longer runs `usd`. The guard, the routes and the change stream stay as they were. The enrolment page is a plain script with no types, so its routes stay out of the contract.

**This replaces the decision of 2026-12-13,** which put the contract in the browser too: an Effect `HttpApi`, served with `HttpApiBuilder` and called with `HttpApiClient`, whose page would say "This page doesn't understand what review serve answered" and ask for a reload. On 2026-12-31, the user chose this instead, since that message could never show:

- **A page never meets another version's server.** Every `review serve` makes a new random token, and the token is part of the page's address. Tried with two runs on one port: the first run's address gave 200, then an empty 404 from the second. The page's script and its routes come from one process.
- **It would have cost** 62 KB gzipped on a page of 119 KB (Schema alone, 24 KB), and a rewrite of the guard and the deciding routes.
- **One real case it would have caught** is an answer cut off because the program died. `send` now takes that as no answer, which the page already says plainly.

### 7. Moves keep history

Each Phase 1 PR moves files with `git mv` and rewrites imports with a codemod script kept in `scripts/` until the last step. It changes logic only where decision 5 or 6 requires. Tests move beside their modules.

### 8. Freshness: contributed checks, not one module

Freshness fingerprints every output from every context's inputs (story's caption limits, images' looks, audio's loudness, render's layouts and fonts, spending's models). Moving it into `manifest`, as first planned, would have made manifest depend on every context.

Instead `manifest` declares a `Freshness` service, and each context provides the check for its own outputs. `app` merges them into one layer, the providers layer's pattern, and `nextOf` and `stageOf` ask the service. The user chose this on 2026-12-13.

Alternative considered: moving freshness and `nextOf` up into `app`, and giving operations access through a service. It's a smaller change, but one module would stay coupled to every context's inputs.

Done in group 4.2:
- `manifest/freshness.ts` holds the `Freshness` record, `FreshnessChecks` and `freshnessOf`.
- `audio`, `story`, `images` and `render` each have a `usecases/src/<context>/freshness.ts` with their share and the input hashes they own.
- `freshness-checks.ts` (`app`) builds the layer. It spreads each share into one `Freshness`, so a field nobody fills is a type error.
- `FreshnessChecks` joined `Ports`, since operations may need only ports; task 5.2 splits `Ports` by context anyway.
- `nextOf` stays in posts: every context that uses it sits above posts.
- Also moved into `manifest`: `withImagesLock` and `TRANSCRIPT_FILE` (beside the store), `withoutFlag`, and the frame-timing helpers (`frameAt`, `framesIn`) that the review notes use.
- After this, `manifest` imports nothing from the contexts above it. Known crossings: 30 → 24.

### 9. Settings files and ports (group 5, as done)

Group 5 changed decision 5 in light of what `context.ts` held. It defined the schemas of config.json and brand.json, which hold settings from several contexts: the brand look, model settings, worlds, mode.

- **Settings files.** On 2026-12-14 the user chose to treat them like post.json. `context.ts`, `Look`, `ModelSettings`, the look's defaults and `PageDecider` (data about who decided) are manifest's now, the shared kernel of the files every context reads.
- **`RunContext`.** The kernel keeps `run-context.ts`, a `RunContext` holding only plumbing (folders, clock, log, keys, terminal, locks). `Context` extends it, so every call that passes a `ctx` still compiles.
- **Ports.** Each context declares its ports in `usecases/src/<context>/ports.ts`. The kernel's `ports.ts` keeps `Check`, `ProviderInfo`, `QueuedRequest` and `MediaTools`, which several contexts share. `app-ports.ts` holds the `Ports` union.
- **Operation types.** On 2026-12-14 the user chose for each operation to declare its own services: `Operation<P, O, R>`. The registry's `AppOperation` needs at most `Ports`, so the app checks every operation's needs are provided. `AnyOperation` is for code that only reads an operation's name and parameters.
- **`media` depends on `manifest`.** Shared adapters read the providers' environment (keys, endpoints), which comes from the run's settings.
- **App-level now:** `jobOffers` (every job's provider) and the `models list` operation that uses it.

Left for later: `inputs.ts`, which decides who may approve, asks review whether the page may decide. That's the last crossing from kernel.

### 10. The remaining pairs (group 6)

Pure functions of a post, and files every context reads, moved down to the contexts that use them:
- to the manifest: clip carry-over, the clip-request hold, attempt lines, the transcript reader, platforms and platform limits, the resolved look, the image size, a beat's seed, the copy file's name, and reading worlds and characters with their file schemas (decided 2026-12-18: world.json and character.json are shared files, like config.json);
- to story: caption grouping and caption checks;
- to the kernel: `ClipTools` and `RhythmFinder`, tool adapters like `MediaTools`;
- retagged: `decider.ts` and `ai-parts.ts` (manifest), and `length-warnings.ts` (story).

Operations moved to the context that owns their decision:
- `post review` to review; `post finalize` and `post publish` to publishing; `post archive` stays in posts;
- `note export` and `post report` to publishing: they present its copy and stats;
- `post show` and `post list` to the app. Their output joins every context's typed rows (carousel, covers, worlds, caption edits), which the manifest can't name, so they are a read model above the contexts.

Calls that go up became services the manifest (or the asking context) declares, a context above implements, and the app provides, as decision 8 did for freshness:
- `OutboxSync`: render, posts and review bring the outbox in step after a change; publishing mirrors the files.
- `SavedRequests`: posts and story say how to fetch a paid image request; images knows.
- `PromptChecks` (declared in `story/ports.ts`, its only user): beat set's prompt warnings; images reads the model.
- `PostStatusChecks`: a post's freshness plus render's share (carousel steps, clip problems, whether a reviewed draft stays), which `nextOf` reads.

Known crossings: 22 → 4. Left: `inputs.ts` asking review whether the page may decide (kernel), and the review page importing review and spending, which `review-contract` replaces in Phase 1.

Then the kernel's two: the user-decision gate (`requireUser`, `confirmByUser`, `pageDecisionsOn`) left the kernel's `inputs.ts` for `manifest/user-decisions.ts`, since story, images, render, review and the app all ask it. Whether a passkey is enrolled, the one thing it asks review, is a `PasskeyStatus` service the manifest declares and review provides (`passkeyStatusLayer`), like the services above. `requireKey` takes the kernel's `RunContext`. Known crossings: 4 → 2, both the review page's.

### 11. The kernel package (group 7.1, as done)

The 23 kernel files and their tests moved into `packages/kernel` with `git mv`, by the layer they came from: `domain/` (errors, days, problems, unknown keys, next steps, closest), `application/` (the run context, files and locks, inputs, steps, ports and the tools' ports) and `infra/` (processes, tools, the keychain and the confirm dialog). `scripts/move-imports.ts` rewrote 223 files' imports: outside the kernel they import `@shorts-studio/kernel`, whose `src/index.ts` only re-exports; inside, they import each other by relative path.

- **Test helpers:** `@shorts-studio/kernel/test` holds `tempDir`, `testRunContext` and the fast-forward clock, which moved from usecases' `test/lock.ts`. Usecases' `testContext` builds on `testRunContext`, so the two can't drift.
- **A kernel test can't reach upward:** the two `unknownKeysIn` cases that used `CaptionEdits` as their example moved beside it in the manifest (`caption-edits.test.ts`).
- **The check:** `check-boundaries.ts` resolves `@shorts-studio/<name>` to the package's `src/index.ts` and `<name>/test` to its test helpers. A context's package may declare only the packages of contexts it may depend on, besides the shared tsconfig; a layer package counts as no context's, so a kernel test can't depend on usecases either.
- **Not a crossing to undo:** the layer packages and the apps declare `@shorts-studio/kernel` and import it by name.
- **Test helpers stay out of production code:** the biome rule now also bars the bare `@shorts-studio/<name>/test`, which its `/test/*` pattern didn't match.
- **turbo's cache follows package dependencies:** a `transit` task makes `check-types` and `test` of a package run again when a package it depends on changes. Before, a kernel edit left the other packages' results cached as passing. Since then, one type check and one test run cover every package, without turbo, so a new package needs no scripts or test configs of its own.

### 12. The manifest package (group 7.2, as done)

The 59 manifest files moved into `packages/manifest` with `git mv`, by the layer they came from, as the kernel's did. The folders are flat. `review-page/decider.ts`, which mints and checks the page's decider, became `application/page-decider.ts`, beside `decider.ts`.

- **Two names were exported twice,** which `export *` refuses. The attempt history's `Job` is now `AttemptJob`, and the two copies of `optional` gave way to the kernel's `setting`, which was the same function.
- **Tests stay at the level they can reach.** `post-names.test.ts` and `slots.test.ts` stayed in usecases, since they run real operations. The cases of `post-store.test.ts` that check steps against the operations list became `usecases/src/post-not-found.test.ts`, and the FAL and Together cases of `env.test.ts` became `providers/src/address-checks.test.ts`.
- **Test helpers:** `@shorts-studio/manifest/test` holds `testContext`, the fake attempt history with its contract, `seedPost` and `handEdit`. Usecases' `test/posts.ts` keeps the helpers that need story or render.
- **`post-price.ts`:** the manifest has the `PostPrices` service; its implementation is still the app's, in usecases.
- **Not safe for a browser:** the manifest's index, like the kernel's, also exports code that reads files. The page takes only types from the workspace (decision 6), so neither needs an entry of its own for it.

### 13. The review contract (group 8, as done)

`batch.ts` moved whole with `git mv`. The types of the answers came from the review page's `view.ts`, `inbox.ts`, `approval-gaps.ts`, `slides.ts`, `changes.ts` and `apply.ts`, and from the page's own copies; the bodies' schemas from `signature.ts` and `routes.ts`.

- **`CarouselStatus`** moved from `domain/src/carousel.ts` to the manifest, since the page shows it and the contract may depend only on the manifest and the kernel.
- **`Registration`** stays in `signature.ts`, with the enrolment page's routes. It uses the contract's `Base64Url`, so the pattern isn't copied.
- Known crossings: 2 → 0.

## Risks / Trade-offs

- **[The order of open work (task 1.1).]** On 2026-12-13, the user chose to start Phase 0 before `fal-safety-flag` and `renderer-text-layers` are archived. Their code is already on main (`23bb28a70`, `510082954`). What's left of them is the user's paid FAL check, the user's CapCut check, and archiving, which touches only `openspec/`. Phase 0 changes `packages/`, `apps/` and `scripts/`, so the two don't conflict. `signed-review`, `review-page-layout` and `creative-modes` are merged and wait only for their archives.

- **[Every step conflicts with open branches.]**
  - Each step's PR is merged quickly.
  - The step's OpenSpec task names the open branches to rebase.
  - `fal-safety-flag` and `renderer-text-layers` should land before Phase 0.
- **[`manifest` grows into a big shared package that every context touches.]**
  - It holds only schemas, pure functions of a post, and the store.
  - Behaviour stays in contexts; the check rejects `manifest` importing any context.
- **[The Nix package or the Bun binary breaks on a new workspace package.]** Every step runs `nix build` and CI's binary smoke test before merge. `flake.nix`'s `pnpmDeps` hash is refreshed in the same PR.
- **[A codemod rewrites an import wrongly.]** Types and tests catch most. `check-boundaries` catches the rest, and the PR's verification walks the CLI and MCP flows.
- **[About 13 PRs of mostly moved code is a long migration.]** Every step leaves `main` consistent and shippable, so the work can pause after any step.

## Migration Plan

1. **Phase 0, in place, about 6 PRs:**
   - `check-boundaries.ts` with the known pairs;
   - split `direction.ts`;
   - post.json schemas, `Via`, locks and `nextOf` toward the future `manifest` folder;
   - `Context`'s business fields into services, and per-context ports;
   - `attempt` toward render;
   - the remaining pairs, until none are allowed.
2. **Phase 1, one PR per package:** kernel, manifest, review-contract, brand, spending, posts, story, audio, images, media, render, publishing, review, then `app`. The last PR removes `packages/domain`, `packages/usecases` and `packages/providers`.
3. **Rollback:** each step is one squash-merged PR, so reverting it restores the previous layout. The review-contract step can be reverted alone; the page then types the answers by itself again.
