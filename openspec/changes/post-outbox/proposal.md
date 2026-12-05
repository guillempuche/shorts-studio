# Outbox: drafts and finished posts on every device

Builds on: nothing

## Why

The user reviews drafts and posts from a phone, but every file shorts-studio makes stays in the post's folder on the machine that made it. Today the user copies `draft.mp4` or `final.mp4` by hand, or points `SHORTS_POSTS_DIR` at a synced folder, which the post locks and the spend ledger can't share safely (`docs/getting-started.md` asks to work on a post on one machine at a time).

## What Changes

- **An outbox folder**, set by `outbox.dir` in `config.json` (or `SHORTS_OUTBOX_DIR`), for example a folder inside Dropbox, OneDrive or iCloud Drive. Unset, nothing is copied.
- **Two subfolders, by who acts next:**
  - `review/<slug>/draft.mp4`: each new draft waiting for the user's review, so it can be watched on a phone. It's removed once the review is recorded.
  - `ready/<slug>/`: the approved draft as `video.mp4` (or `final.mp4` once `post finalize` records one), and `copy.md`, the copy `copy set` wrote for each platform (daily-loop), ready to paste.
- **Only these copies leave the post's folder.** The post's folder stays the source of truth; the outbox holds copies, and deleting it loses nothing.
- **No half-written files.** Each file is written under a temporary name in the outbox and renamed once whole, so a sync client never uploads part of a video.
- **Replaced, not piled up.** A new draft, approval or final video replaces the post's copies; `post archive` removes the post's `ready/` folder.
- **`doctor`** checks the outbox folder exists and is writable, and warns when it's inside the posts or data folder.
- **`docs/getting-started.md`** describes reviewing on a phone: watch the draft from `review/`, then run `post review` over SSH from the phone. An SSH session is an interactive terminal, so the approval stays the user's own.

## Capabilities

### New Capabilities

- `outbox`: copying drafts that wait for review and approved videos to a folder outside the posts folder.

### Modified Capabilities

None.

## Impact

- `packages/usecases/src/operations/draft.ts`, `lifecycle.ts` (review, finalize, archive) call one outbox step after their own write.
- Config schema (`outbox.dir`), `pnpm schemas`, `doctor`.
- Carousel slides (openspec/changes/carousel) join `ready/` when that change lands; this change doesn't wait for it.

Not part of this change: uploading to any service or API, syncing the posts folder itself, and carousel slides.
