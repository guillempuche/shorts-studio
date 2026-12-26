# The next step when a world can't be read

Builds on: nothing

## Why

When the file of a world a post uses is gone or has a mistake, `post show` warns about it but still names a next step that can only fail: `draft render`, `script approve`, `image generate` or `capcut export`. An agent that follows next steps runs it, gets the world's error, asks `post show` again and is sent back to the same command. The spec already says `post show` tells the user to restore the world or set another; the next step doesn't.

## What Changes

- **The world comes first.** Where the next command needs a world that can't be read, `next` and `nextSteps` start with the world: which one, which beats use it, what's wrong and which file to fix. The command follows it. A deleted world also gets the choice of another one, with what that costs: a new approval, and most images made again.
- **Only where the command would fail.** Steps that don't need the world stay as they are: transcribing, planning beats, writing prompts and the script, watching and reviewing an up-to-date draft, publishing, a carousel's steps. An image already paid for is fetched first, where that can work.
- **Plain words in storyteller posts,** from the plain-words table.
- **A draft made with a world's draft hints isn't called changed because the world can't be read.** An approved one keeps its export and finalize steps after the world's, and a rejected one still asks the user whether to rework or archive it.
- **The errors agree.** A broken world's error starts with the user's step (today its only step is `world check`, which repeats the problem), and `capcut export` on a draft that needs fixes names the world before `draft render`.
- **Covers and previews need only the world of the beat they draw.** `cover render` and `draft preview --at` work while another beat's world can't be read. `draft preview --sheet` draws every beat, so it still stops.
- **CHANGELOG.md:** `[Unreleased]` gets one `### Changed` heading, and lines about new things move under `### Added`.

Not part of this change: repairing a world's file, a command that moves a whole post to another world, the review page (it already shows the problem on the script it stops), and which worlds each command refuses. A world whose model isn't offered or whose pictures folder can't be opened isn't caught before the command that needs it: that command's error names the fix.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: a post's next step names a world that can't be read, before a command that needs it.
- `media-pipeline`: a cover or a single preview frame needs only the world of the beat it draws.

## Impact

- `packages/usecases/src`: the freshness record and images' share of it, `posts/world-steps.ts` and `operations/post.ts` (next steps), `worlds.ts` (the broken world's error), `draft-hints.ts`, `covers.ts`, `operations/cover.ts`, `operations/draft-preview.ts`.
- `packages/domain/src/plain-words.ts`.
- `draft preview`'s `inputHash` becomes optional in its output: left out while a world the draft needs can't be read.
- `docs/architecture.md`, `CHANGELOG.md`. No change to `post.json`, spending or the user's decisions.
