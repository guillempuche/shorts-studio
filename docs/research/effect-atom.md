# Effect Atom, and Effect's state, queue and stream tools, for the review page and the CLI

What Effect Atom is in `effect@4.1.2`, what it would cost the review page, and where it and the rest of Effect would make shorts-studio's state, streams and data handling cleaner. Researched on 12 December 2026 against the vendored source (`docs/vendors/effect`, tag `effect@4.1.2`) and the installed `node_modules/.pnpm/effect@4.1.2`. Line numbers in the review page's code are those of commit `158fb9b78`. Paths `V/…` are short for `docs/vendors/effect/packages/…`.

**In short:** keep Atom out of the review page for now. The page has about five pieces of state, and plain React already holds them, cancelling stale requests correctly. Atom would add a dependency, about 41 KB gzipped even for one atom, and an API whose every export is marked unstable, for little gain. The real gain is on the server. A page that shows a day or a stage decodes every post.json in the posts folder on each look, request and notification, so a review process now keeps each decoded post while its text stays the same (section 5). After that, the next gain is per-post reloads driven by the change events the server already sends.

## 1. What Effect Atom is in 4.1.2

### Where it lives

- **The core ships inside `effect` 4.1.2** as `effect/reactivity`. It is exported at `V/effect/package.json:50` and has these modules (`V/effect/src/reactivity/index.ts`): `Atom`, `AtomRegistry`, `AsyncResult`, `AtomRef`, `AtomHttpApi`, `AtomRpc`, `Hydration` and `Reactivity`. The installed typings are in `node_modules/.pnpm/effect@4.1.2/node_modules/effect/dist/reactivity/*.d.ts`, for example `Atom.d.ts:252` (`make`), `:677` (`family`), `:603` (`fn`), `:710` (`keepAlive`), `:1276` (`optimistic`).
- **React needs a new package, `@effect/atom-react@4.1.2`** (`V/atom/react/package.json`). It is MIT, its peers are `react >=19 <20` and `scheduler >=0.25 <0.29`, and it is released with `effect` at the same version. The page already bundles `scheduler@0.28.0` through `react-dom`. Vue and Solid bindings are in `V/atom/vue` and `V/atom/solid`. The old standalone `@effect-atom/atom` is not used in v4.
- **The name `Result` is now `AsyncResult`.** It is `Initial | Success | Failure`, each with a `waiting` flag (`V/effect/src/reactivity/AsyncResult.ts:58`, `:159`). Helpers include `match` (`:609`), `matchWithWaiting` (`:683`), `builder` (`:803`) and `all` (`:733`).

### The model

| Piece                                                   | What it does                                                                                                                                                                  | Source                                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `Atom.make(value)`                                      | A writable state atom.                                                                                                                                                        | `Atom.ts:435-458`, `state` at `:534`                                                          |
| `Atom.make(get => …)`                                   | A derived atom that reads others through `get` and recomputes when they change.                                                                                               | `Atom.ts:435`, `AtomContext` at `:174-206`                                                    |
| `Atom.make(effect)` / `(get => effect)`                 | An async atom whose value is an `AsyncResult`. The Effect runs in a scope that closes when the atom is disposed or recomputed, so an older request is interrupted, not raced. | `makeEffect` at `Atom.ts:556-603`                                                             |
| `Atom.make(stream)`                                     | An atom that holds a Stream's latest element as `Success` with `waiting: true` until the stream ends.                                                                         | `makeStream` at `Atom.ts:912-975`                                                             |
| `Atom.fn(…)`                                            | A writable function atom: writing an argument runs the Effect or Stream, and `Reset` or `Interrupt` control it.                                                               | `Atom.ts:1164-1221`                                                                           |
| `Atom.family(f)`                                        | One memoized atom per key, held by `WeakRef`.                                                                                                                                 | `Atom.ts:1442-1484`                                                                           |
| `keepAlive` / `autoDispose` / `setIdleTTL`              | Atoms are disposed when nothing reads them. These keep one alive, undo that, or set an idle time.                                                                             | `Atom.ts:1572`, `:1589`, `:229`                                                               |
| `refresh`, `withRefresh`, `swr`, `refreshOnWindowFocus` | Run again on request, on a timer, stale-while-revalidate, or when the window gets focus.                                                                                      | `Atom.ts:2578`, `:1913`, `:1943`, `:2287`                                                     |
| `optimistic`, `optimisticFn`                            | Show a write at once, then roll back if it fails.                                                                                                                             | `Atom.ts:2047`, `:2151`                                                                       |
| `subscriptionRef`                                       | A writable atom backed by a `SubscriptionRef`.                                                                                                                                | `Atom.ts:990`                                                                                 |
| `kvs`, `searchParam`                                    | Atoms stored in a `KeyValueStore` or the URL.                                                                                                                                 | `Atom.ts:2308`, `:2374`                                                                       |
| `toStream`, `get`, `set`, `mount`                       | Use atoms from Effect code through the `AtomRegistry` service.                                                                                                                | `Atom.ts:2468-2593`                                                                           |
| `AtomRegistry.make`                                     | The store. React's default registry uses `scheduler` at low priority and a 400 ms idle TTL.                                                                                   | `AtomRegistry.ts:133`, `V/atom/react/src/RegistryContext.ts:25-50`                            |
| `Reactivity`                                            | Key-based invalidation: a `mutation` with keys refreshes every `query` with the same keys.                                                                                    | `Reactivity.ts:321`, `:346`, `:403`; atoms opt in with `Atom.withReactivity` at `Atom.ts:890` |
| `AtomHttpApi`, `AtomRpc`                                | Typed query and mutation atoms over an `HttpApi` or an `Rpc` group.                                                                                                           | `AtomHttpApi.ts:166`, `AtomRpc.ts`                                                            |

### How it runs in React

The hooks in `V/atom/react/src/Hooks.ts` are `useAtomValue` (`:187`, with an optional selector), `useAtom` (`:364`), `useAtomSet` (`:291`, with `mode: "promise" | "promiseExit"` for `fn` atoms), `useAtomRefresh` (`:333`), `useAtomMount` (`:259`), `useAtomSuspense` (`:463`), `useAtomSubscribe` (`:499`) and `useAtomRef` (`:531`). Every read goes through `React.useSyncExternalStore` (`Hooks.ts:101`, `:117`), so it is safe under concurrent rendering. `RegistryProvider` (`RegistryContext.ts:79`) scopes a registry to a subtree. Without it, one module-level registry is used (`:47`).

### What it costs the page

These were measured with the page's own build settings: rolldown 1.2.15, `iife`, minified, `NODE_ENV=production` (`apps/review-page/build.ts:101-123`). Each scratch entry rendered one React component; `base` has `useSyncExternalStore`, `EventSource` and `fetch`. The bindings were bundled from the vendored `Hooks.ts` and `RegistryContext.ts` against the installed `effect@4.1.2`. The scratch files are outside the repository.

| Bundle                                              |  gzipped |                          Added to React alone |
| --------------------------------------------------- | -------: | --------------------------------------------: |
| React + react-dom (`base`)                          |  67.8 KB |                                             — |
| + `Effect.runFork` and `Stream` only                |  77.4 KB |                                       +9.6 KB |
| + `Schema` only                                     |  91.2 KB |                                      +23.4 KB |
| + one sync `Atom.make(0)` and `useAtom`             | 108.7 KB |                                  **+41.0 KB** |
| + Stream atom, Effect atom, `family`, `fn`, refresh | 109.8 KB |                                      +42.0 KB |
| + Schema and one Atom                               | 109.8 KB | +42.0 KB (Atom adds 18.6 KB on top of Schema) |

The page was **114.4 KB** gzipped when measured: script with its licence notices, plus stylesheet. Atom would add about **41 KB** to that, over a third more, before a line of the page's own code changes. The page is served from the user's own machine, so size costs only parsing time, not network time; it is a cost to weigh, not a limit.

Even a sync atom costs this much because tree-shaking can't remove the rest: `Atom.ts` builds values when its module loads, such as `runtime = context()` (`Atom.ts:875`, a `Layer.MemoMap` with `Reactivity`) and `windowFocusSignal` (`:2237`). It also imports `Stream`, `Channel`, `Schema`, `KeyValueStore`, `SubscriptionRef` and `Reactivity` at the top (`Atom.ts:14-43`). `AtomRegistry.ts` imports `Schema`, `Stream`, `Queue` and `Layer` too (`AtomRegistry.ts:13-29`).

### The strict CSP

The page is served with `script-src 'self'; style-src 'self'` and no `unsafe-eval` (`apps/cli/src/review-page/guard.ts:64-65`). None of the measured bundles contains `eval(` or `new Function(`, and Atom adds no inline scripts or styles. **Atom works under the CSP.** Security doesn't rule it out.

## 2. Where it would help, and where it wouldn't

### 2.1 The review page (browser)

The page holds this state today:

| State                                      | Where                                      | How                                                                                                |
| ------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Posts answer, `readAt`, connection message | `apps/review-page/src/App.tsx:54-56`       | `useState`, a `load()` with a read counter so an older answer can't replace a newer one (`:64-87`) |
| Change stream                              | `App.tsx:89-96`, `api.ts:90-99`            | `EventSource`; each event or reconnection runs `load()`, which reads **every** post again          |
| The user's choices                         | `App.tsx:29-43`, `:57`                     | `useReducer`; `keep` drops choices whose entries left (`model.ts` `keptChoices`)                   |
| Nonce for the passkey                      | `ConfirmBar.tsx:60-82`                     | `useEffect` with a `setTimeout` loop and a `current` flag                                          |
| Draft checks                               | `Card.tsx:226-240`                         | `useEffect` + `useState`, one request per `slug` and `hash`                                        |
| Notes                                      | `Board.tsx:47-97`, `Decisions.tsx:268-290` | `await save()`, then `reload()`                                                                    |
| Toasts                                     | `App.tsx:53`, `:176-196`                   | Base UI's `Toast.useToastManager`                                                                  |

Atom could express each of these. **Posts** would be a `family` of per-slug atoms, refreshed by the stream:

```ts
// before: App.tsx:67-96: load() re-reads all posts on every change
// after (sketch)
const events = Atom.make(Stream.callback<ReadonlyArray<PostChange>>((queue) => /* EventSource → queue */))
const post = Atom.family((slug: string) =>
  Atom.make((get) => Effect.tryPromise(() => getJson<PostOnPage>(`api/posts/${slug}`))))
// a writer atom subscribes to `events` and calls get.refresh(post(slug)) for each changed slug
```

`makeEffect` interrupts the older request when an atom recomputes (`Atom.ts:567-571`, `closeScope` at `:605`), which would replace the `reads` counter. **The nonce** would be `Atom.make(Effect.repeat(freeze(items), …))` mounted while the dialog is open. **Checks** would be `family((key: `${slug} ${hash}`) => Atom.make(…))`, and **notes** could use `Atom.fn` with `optimistic`.

**The honest cost:** a new dependency, about 41 KB gzipped, and exports all marked `@stability unstable`, so an Effect upgrade may change them. In return, the page would replace three `useEffect`s, each a dozen lines, that already handle cancellation correctly (`current` flags, the `reads` counter). React and Base UI already cover toasts and focus. Optimistic notes gain nothing: a note saves on the same machine in milliseconds, and when the draft changed, the server refuses it and the text has to stay in the box anyway (`Board.tsx:97`). **Recommendation: no Atom on the page.**

Atom would start to pay off on the page under these conditions:

1. The page shares Effect `Schema` with the server to decode its answers. That would already cost 23 KB, and Atom would then add about 19 KB.
2. The page's state grows. The `creative-modes` change, for example, may add per-beat editing state.

Even then, measure first.

**What to take from Atom without Atom:** per-post state, and refreshing only what changed. The server already sends `[{ slug, parts }]` on every change (`changes.ts:19-22`, `routes.ts:234-243`), but the page ignores what's in the event and reads every post again (`api.ts:95-96`). A `GET api/posts/:slug` route and a `Map<slug, PostOnPage>` in the page would cut each change from N post views to one. This works with plain React: a small `useSyncExternalStore` store, or the existing `useState`. Section 4 sizes it.

### 2.2 The server: the SSE change stream

`watchChanges` (`packages/usecases/src/review-page/changes.ts:124-144`) polls with `Stream.fromEffectSchedule(look, Schedule.spaced(every))` (`V/effect/src/Stream.ts:498`) and diffs with `Stream.mapAccum`. That's already idiomatic. Two problems remain:

1. **One poller per connection.** The route builds a new `watchChanges` for every `GET api/events` (`routes.ts:234-243`). Two tabs, or a tab and a reconnecting one, means two loops, each reading and decoding every post every second.
2. **Every look decodes every `post.json` in full.** `snapshotOf` calls `readPost` (`changes.ts:61-76`), which parses JSON and runs the full `Post` schema (`post-store.ts:113-143`), every second for every post, just to compare four fields.

**Fix 1: share one poller.** (Dropped once posts were memoized; see sections 4 and 5.) Use `Stream.share` (`V/effect/src/Stream.ts:9465`). It runs the source once for all subscribers, and with `idleTimeToLive` it stops when the last one leaves:

```ts
// before (routes.ts:237)
HttpServerResponse.stream(watchChanges(page.ctx, page.selected, page.every).pipe(…))

// after (sketch): built once per review serve, in the routes' scoped layer
const changes = yield* Stream.share(watchChanges(page.ctx, page.selected, page.every), {
  capacity: 16, strategy: "sliding", idleTimeToLive: "5 seconds",
})
// each GET api/events: HttpServerResponse.stream(changes.pipe(Stream.map(toSse), …))
```

A subscriber that joins late misses earlier diffs. That's harmless, since the page reads everything again when it connects (`api.ts:95`). `SubscriptionRef` (`V/effect/src/SubscriptionRef.ts:116`, with a `replay: 1` PubSub; `changes` at `:166`) would fit if subscribers needed the **current snapshot map** rather than diffs. They don't, so `share` is simpler. `PubSub` directly (`V/effect/src/PubSub.ts:320-520`) is what `share` uses inside, so there's no reason to write it by hand.

**Fix 2: a stat stamp before the decode.** (Replaced by comparing the text; see section 5.) `post.json` is always replaced by renaming a temporary file over it (`packages/kernel/src/application/files.ts:66-77`), so its `ino:size:mtimeMs` changes on every write. Keep the last stamp and snapshot per slug, and decode only when the stamp changed. The repository already computes such stamps in three places: `stampOf` (`routes.ts`), `sheetsStamp` (`changes.ts:40-47`) and, implicitly, the cache buster. Move them into one helper in `files.ts` (one place per fact). This keeps polling, which is right for macOS (see section 3), but an idle second costs a few `stat` calls instead of N schema decodes.

Atom on the server (`AtomRegistry.layer`, `AtomRegistry.ts:200`, with `Atom.toStream` at `Atom.ts:2468`) would also work, but it adds a reactive graph in a process whose only reactive input is a polled disk. `Stream.share` is the smaller tool.

### 2.3 The CLI's data

| Area                                                      | Today                                                                                                                            | Would Atom help?                                                                      | Would other Effect tools help?                                                                                                 |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `post.json` reads and writes (`post-store.ts:113-246`)    | Read and decode on every call; `updatePost` takes the post's file lock, reads again, writes the whole file with a new `revision` | **No.** Several processes share the file, so the truth is on disk, not in a registry. | A stamp-keyed `Cache` (section 3), only in long-lived processes.                                                               |
| Locks and slots (`lock.ts`, `slots.ts`)                   | Lock files across processes, with waits and holder checks                                                                        | **No.**                                                                               | **No.** `Semaphore` and `SubscriptionRef` live in one process; these locks must hold across processes and machines. Keep them. |
| Ledger (`ledger.ts`)                                      | Append-only `ledger.jsonl` under one shared lock                                                                                 | **No.**                                                                               | **No.** Append-only plus a lock is the right shape for a spending cap that several processes must respect.                     |
| History (`history.ts`)                                    | One JSONL per post, written under the post's lock                                                                                | **No.**                                                                               | **No.**                                                                                                                        |
| `review wait` (`operations/review.ts:132-170`)            | A `for (;;)` loop that reads and decodes all of `review/events.jsonl` every 250 ms                                               | **No.**                                                                               | **Yes:** a stat stamp before each read, and a `Stream`-shaped loop (section 3).                                                |
| MCP server (`apps/mcp/src/mcp.ts`)                        | Stateless tools over the same disk; no long-lived state besides the skills and the toolkit                                       | **No.** Nothing to hold.                                                              | Only `review_wait`'s loop, as above.                                                                                           |
| `review serve`'s draft checks (`routes.ts`, `makeChecks`) | `Cache.make` keyed by `slug hash`, capacity 64                                                                                   | —                                                                                     | Already the right tool (`V/effect/src/Cache.ts:297`).                                                                          |

## 3. Better CLI data handling, with or without Atom

**Keep polling as the source of truth.** The repository polls because renders rename files over old ones, and macOS's file watching loses those files (`changes.ts:3-4`). Effect's `FileSystem.watch` (`V/effect/src/FileSystem.ts:415`) wraps Node's `fs.watch` (`V/platform/node-shared/src/NodeFileSystem.ts:660-705`), so it has the same limits. Watching the post's folder rather than the file does see renames into it, so a watcher could be a _wake-up hint_ that makes the next look happen sooner, with the one-second poll kept as the fallback. That's extra code for at most a second of latency on a page a person reads. **Not recommended.**

**`SubscriptionRef` and `PubSub` for change notices.** They only help inside one process. The writers (the agent's CLI and MCP processes, `review serve`'s note routes) are separate processes that share only files, so in-memory notices can't replace polling. Inside `review serve`, the one place they would help (fanning out the poll) is better served by `Stream.share`, as in section 2.2.

**`Cache` for post reads, keyed by stamp.** In `review serve` (long-lived), `Cache.make({ capacity, lookup: (key: \`${slug} ${stamp}\`) => readPostView(ctx, slug) })` (`Cache.ts:297-312`) would let `GET api/posts`and the poller reuse decoded posts until the file changes. The stamp in the key makes it safe with several processes: a write by any process changes the stamp. In one-shot CLI commands, each post is read about once, so a cache only adds code. Even in`review serve`, the stat-stamp check in 2.2 gets most of the gain, so add this `Cache`only if`GET api/posts` shows up as slow.

**`Request` / `RequestResolver` batching.** Not a fit. Batching pays off against a remote service with a batch endpoint. Here, reads go to local files, one each, so there's nothing to batch.

**`KeyValueStore`** (`V/effect/src/persistence/KeyValueStore.ts:256`, with a file-system layer at `:421` and `toSchemaStore` at `:930`). It stores one value per key with no lock and no revision, so it doesn't fit `post.json` (one schema-checked document with a revision, written under a lock), the ledger (append-only) or the history. It could hold small per-machine settings, such as the update check's cache. That code already works, so there's no reason to move it.

**Schema-backed persistence.** Already done: `readPost` decodes exactly, then loosely to report unknown keys (`post-store.ts:79-143`), and `readJsonLines` decodes each JSONL line with a schema (`files.ts:181`). Nothing to add.

**`review wait`.** Two small changes:

```ts
// before (operations/review.ts:155-161)
for (;;) { const events = relevant(yield* readEvents(ctx)); if (events.length > 0) return events; yield* Effect.sleep(POLL_MS) }

// after (sketch)
Stream.fromEffectSchedule(eventsIfChanged(ctx), Schedule.spaced(POLL_MS)).pipe(  // Stream.ts:498
  Stream.map(relevant), Stream.filter((events) => events.length > 0),           // Stream.ts:4235
  Stream.runHead)                                                               // Stream.ts:11324
```

Here `eventsIfChanged` checks the file's stat stamp and reads only when it changed, so 240 reads a minute become 240 `stat` calls. The main gain is the stamp. The `Stream` shape is a readability choice: it matches `watchChanges`, so the two loops read the same way.

## 4. Ranked recommendations

These are re-ranked after the measurements in section 5.

| #     | Change                                                                                                                                                          | Size         | Status                                                                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | **Keep decoded posts in a review process** while their post.json's text stays the same (`Context.postMemo`, one per `review serve` process)                     | Small        | Done                                                                                                                                                                                      |
| 2     | **Reload only changed posts on the page**: a `GET api/posts/:slug` route, and the page acts on the `[{slug, parts}]` it already receives. Plain React, no Atom. | Medium       | Done in #66 (`GET api/posts/:slug`, and the page acts on each event's slugs).                                                                                                             |
| 3     | **The notifier counts on each change** instead of every 10 s                                                                                                    | Small        | Later: it would reuse the change stream                                                                                                                                                   |
| 4     | **One shared change poller** (`Stream.share`, section 2.2)                                                                                                      | Small        | Dropped: with posts memoized, a second tab's poller costs a few file reads a second                                                                                                       |
| 5     | **A stat stamp before reads** (sections 2.2 and 3)                                                                                                              | Small        | Dropped: a stamp can't see a same-size edit in place within the kernel's timestamp granularity, and reading the text is cheap enough                                                      |
| 6     | **`review wait` stamp**                                                                                                                                         | Small        | Dropped: `review/events.jsonl` gains one line per signed batch, so reading it four times a second costs nothing worth code                                                                |
| 7     | **Atom on the page**                                                                                                                                            | Medium–large | Not now: the page's few pieces of state don't need it; about +41 KB gzipped, a new dependency, and every export is marked unstable                                                        |
| —     | Not recommended                                                                                                                                                 | —            | `FileSystem.watch` in place of polling (macOS), `KeyValueStore` for posts, the ledger or the history, `Request` batching, Atom or `SubscriptionRef` in place of file locks, `AtomHttpApi` |

## 5. What the first draft missed: the selection decodes every post

A page started with `--day` or `--in-stage` selects its posts with `postsMatching` (`apps/cli/src/review-serve.ts:28-46`), which calls `readPosts` and so decodes **every** post.json in the posts folder, not just the page's (`packages/manifest/src/application/post-store.ts`, `readPosts`). The selection runs on every change look (each second, per open tab), on every routed request through `onPage` (`apps/cli/src/review-page/routes.ts:44-46`, which includes each picture and video), on `GET api/posts`, and in the notifier every 10 seconds.

A probe on 300 seeded posts of 1.7 KB each: decoding them all took **16.9 ms**, reading and comparing their text **5.2 ms**, and stat-ing them **1.9 ms**. Real posts are larger, and decoding grows with them faster than reading does.

The fix keeps, per post.json path, the last text read and the post decoded from it, and decodes only when the text differs (`readPost`, `Context.postMemo`). Only `review serve` turns it on, with one memo per process, so every selection an MCP session adds shares it. One-shot commands decode as before. The memo compares the text rather than `ino:size:mtime` because commands rename new files into place, but a hand edit can write in place with the same size, and Linux's coarse file clock (a few ms) can leave the times unchanged.

`GET api/posts` and the notifier also read each post's `history.jsonl`, its `script.md` and its brand profile on every call (`packages/usecases/src/review-page/inbox.ts:182`, `:218`; `packages/usecases/src/post-brand.ts:87-99`). The memo doesn't cover those reads. Proposal 2 cuts how often they run.
