# The outbox flow

Read this when `pnpm verify:flows` prints `outbox`: a change to the outbox folder (`outbox.dir`), what it holds, or the commands that keep it in step. Walk it in the sandbox's shell (SKILL.md step 2). The sandbox sets `SHORTS_OUTBOX_DIR` to `$SANDBOX/outbox` and makes it, replacing any value from the user's shell or `outbox.dir` in a config.json: check that the first copy lands there. Never point it at the user's synced folders. `ls -la` the outbox after each step: no `.*.tmp` file is ever left, and each folder holds a `.shorts-outbox.json` naming what it wrote.

## 1. doctor

1. `doctor`: an `outbox folder` row, ok, naming `$SANDBOX/outbox`.
2. `SHORTS_OUTBOX_DIR` can't be changed inside the sandbox, so the failing rows (missing, read-only, inside the posts folder, relative) are the unit tests' (`config.test.ts`); say so.

## 2. A post through the day

Build the post in memory as SKILL.md step 3 says, with a draft whose file is there (`seedUpToDate` and `withDraft` from `packages/usecases/src/test/posts.ts`, on a context from `makeContext` with the sandbox's folders). Write some bytes into its `draft.mp4`.

1. `draft render --post <slug>` (skipped, up to date): `outbox/review/<slug>/draft.mp4` has the draft's bytes; nothing in `ready/`.
2. Run it again: the copy's modification time doesn't move (same hash, not written again).
3. The approval is the user's: record it in memory (a review with `decision: "approve"` and the draft's hash), or mark this step not walked if the run is refused. Then `outbox sync --post <slug>`: `review/<slug>/` is gone, `ready/<slug>/video.mp4` is the draft.
4. `copy set --post <slug> --platform tiktok --description "…"`: `ready/<slug>/copy.md` holds it.
5. `cover render --post <slug> --platform tiktok --beat 0`: `ready/<slug>/cover-tiktok.png`.
6. Put a file of your own in `ready/<slug>/` (`video (1).mp4`).
7. `post finalize --post <slug> --file <a .MOV>`: `ready/<slug>/video.mov`, no `video.mp4`.
8. `post archive --post <slug>`: `ready/<slug>/` holds only your own file.

## 3. Failure

`chmod 555 $SANDBOX/outbox`, then `outbox sync` on an approved post: it fails `failed` naming the folder; `draft render` on it succeeds, with `outboxWarning` naming `outbox sync --post <slug>` (with `--json`) and an `Outbox:` line (without). `chmod 755` it back.

## 4. MCP

`tools/list` lists `outbox_sync`. `tools/call` `outbox_sync` gives what the CLI's `--json` gives.
