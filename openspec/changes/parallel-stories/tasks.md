# Tasks

## 1. Locks and slots

- [x] 1.1 The machine's cache folder (`SHORTS_CACHE_DIR`, shown by `doctor`, inside the worktree sandbox); lock files record their host
- [x] 1.2 `render.slots` (default one per 8 GB, the container's limit when there is one) and `providers.<id>.parallel` (default 3, `config.json` only)
- [x] 1.3 Slots: wait for a free one, saying who holds them; Ctrl-C while waiting; take over a slot whose process is gone on this host or that names another host
- [x] 1.4 `draft render` and `capcut export` hold the post's render lock for the whole run, then one render slot; read the post again under the lock
- [x] 1.5 Over MCP, return `conflict` naming the holder after a set wait for the render lock or a slot, instead of hanging
- [x] 1.6 A post's or the ledger's lock from another host: bounded wait, then `conflict` naming the host
- [x] 1.7 One request limit per provider, shared by making images, fetching saved requests and transcribing
- [x] 1.8 After one of a post's beats fails, `image generate` starts no other beat of it; beats already started finish and save their images; the run fails with that first error. Test: a provider answering 502 (only the in-flight reservations stay) and a cap reached mid-post (the in-flight images are saved)

## 2. Batch commands

- [x] 2.1 `--parallel N` for commands that never ask the user; results in post order; the same `--json` shape; dry runs post by post
- [x] 2.2 Log lines start with the post's slug; Ctrl-C stops all, reports the finished ones and exits 130
- [x] 2.3 Test: five posts, `image generate --parallel 5 --yes`, near the daily cap; the cap holds and no more than 3 FAL requests are in flight

## 3. Agents and docs

- [x] 3.1 The make-shorts skill: one agent session per story
- [x] 3.2 The verify skill: a `concurrency` flow that runs two renders on one post, fills the render slots, checks MCP's `conflict` and Ctrl-C's exit 130; the slots' cache folder is in the sandbox
- [x] 3.3 Architecture (locks, slots and their order), providers (`parallel`), worktrees (the sandbox has its own slots), changelog
