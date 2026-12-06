# How each post did

Builds on: daily-loop

## Why

After `post publish`, a post records only the platform, URL and time. `post report` and `note export` (daily-loop) list how each post was made, but not how it did, so the numbers behind pacing, motion and captions (`packages/domain/src/direction.ts`) still come only from outside research, never from the user's own hooks, lengths and image models.

## What Changes

- **`post stats`** records a platform's numbers for a published post, typed in by the user or the agent from the platform's insights: views, likes, comments, shares, saves, follows gained, average watch seconds, and two retention percentages (watched to the end, didn't swipe away). Each reading keeps the day it was read, so numbers can be added again later; the same day replaces. It works on archived posts too, since numbers come after a post is done.
- **`post report` gains the numbers.** Each row carries the latest reading per platform, with the days since publishing, next to what it already lists, plus the post's length, number of beats and models. `--sort <metric>` orders the rows (counts summed over platforms, rates with `--platform`); `--platform` and `--published` select posts, and sorting includes archived posts. CSV and JSON carry every number, so a spreadsheet can compare posts; the Markdown table sums the counts.
- **`note export`** writes the latest numbers into each post's note.
- **`post publish` again** for a platform keeps its first publish time and its readings.
- **Nothing is fetched.** No platform API or account is involved; the numbers come from the user, as daily-loop leaves reading platforms' stats out.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `post-manifest`: a published platform carries its numbers by day; archived posts still take them; re-publishing keeps them.
- `agent-interface`: report rows and notes carry the numbers; the report sorts by them.

## Impact

- `post.json` schema (`published[].stats`), `packages/domain/src/report.ts` (`ReportRow`), the `post report` and `note export` operations, a new `post stats` operation (CLI and MCP), `post publish`, the make-shorts skill, `pnpm schemas`.

Not part of this change: reading numbers from platform APIs, charts, and changing `direction.ts` from the results.
