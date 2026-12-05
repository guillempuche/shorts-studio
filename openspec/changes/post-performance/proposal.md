# How each post did

Builds on: daily-loop

## Why

After `post publish`, a post records only the platform, URL and time. `post report` and `note export` (daily-loop) list how each post was made, but not how it did, so the numbers behind pacing, motion and captions (`packages/domain/src/direction.ts`) still come only from outside research, never from the user's own hooks, lengths and image models.

## What Changes

- **`post stats`** records a platform's numbers for a published post, typed in by the user or the agent from the platform's insights: views, likes, comments, shares, saves, and average watch time when the platform shows it. Each entry keeps the day it was read, so numbers can be added again later.
- **`post report` gains the numbers.** Each row carries the latest numbers per platform next to what it already lists, plus the post's length, number of beats and image models. `--sort <metric>` orders the rows. The CSV and JSON formats carry them too, so a spreadsheet can compare posts.
- **`note export`** writes the latest numbers into each post's note.
- **Nothing is fetched.** No platform API or account is involved; the numbers come from the user, as daily-loop leaves reading platforms' stats out.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `post-manifest`: a published platform can carry its numbers, read on a given day, and the report lists them.

## Impact

- `post.json` schema (`published[].stats`), `packages/domain/src/report.ts` (`ReportRow`), the `post report` and `note export` operations, a new `post stats` operation (CLI and MCP), `pnpm schemas`.

Not part of this change: reading numbers from platform APIs, charts, and changing `direction.ts` from the results.
