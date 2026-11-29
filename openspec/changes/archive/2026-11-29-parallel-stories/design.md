# Design

## Context

See proposal.md for why. Today, `withLock` (`packages/usecases/src/lock.ts`) retries one lock file for up to 10 s and then fails `conflict`, naming the holder. A lock file records `{pid, command, since}`. A lock counts as stale when its pid is dead, it was taken before boot, or its pid was reused. A post has two locks: `post.json.lock`, held only inside `updatePost`, and `images.lock`, held for a whole `image generate`. The ledger has its own lock. `draft render` and `capcut export` take no lock while ffmpeg runs. Batches run posts one after another in `apps/cli/src/cli.ts`. MCP calls run concurrently, and an operation can't tell an MCP call from a CLI call.

## Goals / Non-Goals

**Goals:** one render per post at a time; a per-machine limit on renders and on each provider's requests; agents never hang on a wait; batches that can run in parallel.

**Non-Goals:** fairness between waiters (no queue order); lowering one draft's memory (render-memory).

## Decisions

### 1. A lock-file semaphore for slots

A pool of N slots is N lock files, `<cache>/slots/<pool>-<i>.lock`, for example `render-0.lock` and `provider-fal-2.lock`. A command takes the first free one through `takeLock`, the same code the post locks use, so every stale rule applies. It retries every 100 ms with 0–50 ms of jitter. A process's own slots are never stale to it, so two fibers of one batch count as two holders.

_Alternative:_ an Effect `Semaphore`. Rejected: it only counts within one process, and the user runs one agent session per story, each its own process.

### 2. Where the slots live

Slots live in the machine's cache folder:

- `~/Library/Caches/shorts-studio` on macOS;
- `$XDG_CACHE_HOME/shorts-studio`, else `~/.cache/shorts-studio`, on Linux;
- `%LOCALAPPDATA%\shorts-studio\cache` on Windows.

`SHORTS_CACHE_DIR` moves the folder. It's a path, not a setting. The worktree sandbox points it into `.sandbox/cache`, so a worktree's renders don't count against the machine's slots. That's accepted: the sandbox exists to keep branch code away from real files.

### 3. A per-post render lock, and the lock order

`draft render` and `capcut export` take a new `render.lock` in the post folder for the whole run, and a render slot only around their ffmpeg work, so their checks and an up-to-date draft never wait for other posts' renders. `post.json.lock` can't do the job: `updatePost` takes it at the end of a render, and locks aren't re-entrant.

The order is always the post's render or images lock, then a slot, then `post.json.lock` or the ledger's lock. Nothing that holds `post.json.lock` or the ledger's lock ever waits for a slot, and no command uses both slot pools, so the locks can't deadlock. After taking the render lock, the command reads the post again: if a run it waited for has just rendered the draft, it skips the work.

### 4. How long a command waits

`RunMode.via` says whether a call came from the CLI or MCP. The MCP server sets it.

- **Over MCP:** the render lock and slots wait 60 s, then return `conflict`, naming the holder. Its fix says to wait for that command; a slot's fix also points the agent at `post_show`.
- **On the CLI:** they wait until free, for at most 30 min. The ceiling catches a holder that can't be judged, such as a reused pid with no `ps`. It ends in the "delete this file" error that locks already give.
- **Everything else** keeps today's 10 s: `post.json.lock`, `images.lock` and the ledger.

While waiting, a command logs who holds the lock or slots, once at the start and then every 30 s.

### 5. Machines

Lock files now record `host` (`os.hostname()`, for people to read) and `machine`, a random id made once in the machine's cache folder (`<cache>/machine-id`). A lock counts as another machine's only when both its `machine` and its `host` differ from this machine's. Either alone can change on the same machine: on macOS the host name follows the network, and the system may empty the cache folder, which holds the id. Judged by one alone, this machine's own crashed lock could look like another machine's and never be taken over. Old files without `machine` still parse, and count as this machine's.

- **A slot naming another machine** is stale, because the cache folder belongs to this machine.
- **A post's or the ledger's lock naming another machine** isn't judged by a pid on this machine. That number means nothing here, yet today it decides whether the lock is stale. The command waits out its bound, then fails `conflict`, naming the host and the file to delete if nothing runs there.

### 6. Default slots

The default is `max(1, floor(memory / 8 GiB))`.

- The memory is `process.constrainedMemory()` when it's above 0 and below `os.totalmem()`; otherwise it's `os.totalmem()`.
- The default is worked out in the providers layer and handed in through the context, so use cases don't read `os`.
- render-memory revisits the 8 GB once it has measured drafts.

### 7. Provider request slots

The pool is `provider-<id>`, sized by `providers.<id>.parallel`, default 3. A beat holds its slot from before it reserves until its image is saved. That covers both passes of `image generate`: fetching saved requests, and sending new ones. Each transcription call holds one too. Inside a post, `image generate` still runs at most 3 beats at once, and the provider pool caps the total across posts.

`providers` is set in `config.json` only, like `models`, because it's keyed by provider id. An entry for a provider no job uses limits nothing, so `doctor` warns, as it does for a model no provider in use claims.

### 8. What `image generate` does after a failure

The pass of new requests runs every beat through `Effect.result`, with a shared `stopped` flag:

- a beat checks the flag before it waits for a slot, and again before it reserves;
- the first failure sets the flag and stores the error, kept by when it happened, not by beat order;
- once the pass ends, the run fails with that error. An `OverBudget` still becomes `stoppedByCap`, which lists the images it saved.

The slot wait and the flag check stay outside the send that can't be interrupted, so Ctrl-C still ends a wait at once. The pass that fetches saved requests is free, so it fetches every one before failing with its first error, as today.

### 9. `--parallel` on the CLI

`--parallel N` is a CLI flag on batch commands whose surface is `cli-and-mcp`. CLI-only commands ask the user, so they don't get it.

- **Output:** each post runs with a `ctx` whose `log` starts every line with `<slug>: `, in every batch. Results go into a buffer and print in post order as soon as every earlier post has printed.
- **Dry runs:** a dry run, or a spending command without `--yes`, ignores N and says so once. Each post's budget counts the earlier posts' plans, so they have to run in order.
- **Ctrl-C:** the interrupt handler prints every finished post in order. `--json` reports the rest as `{ ok: false, error: { code: "interrupted" } }`, and the batch exits 130 whatever the other posts did.
- **Repeats:** a slug given twice runs once.

## Risks / Trade-offs

- [Waiters have no queue order; one batch can take every freed slot before another session] → the bounded wait over MCP turns a long wait into `conflict`, and the CLI says who holds the slots.
- [Two processes find the same slot stale and both take it over] → a command removes a stale lock only if the file still holds what it judged stale, and the jitter spreads the tries. What's left needs a crash, then two commands within the same instant, and costs one render too many, not lost data.
- [The cache folder can't be written, for example a read-only home in a container] → the error names `SHORTS_CACHE_DIR`.
- [`process.constrainedMemory()` is missing or wrong in the Bun binary] → the default falls back to `os.totalmem()`, and `render.slots` overrides it.
- [An MCP client cancels before the 60 s wait ends] → a cancelled call releases its lock and slot, so nothing is left held.
- Left as it is today: `audio transcribe` takes no post lock, and `image generate` can replace images while `capcut export` runs.

## Migration Plan

New settings are optional and old lock files still parse, so nothing needs migrating. To roll back, revert the change: lock files written with `host` still parse under the old code, which ignores unknown fields.
