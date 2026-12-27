# A post answers to the name it was created with

Builds on: nothing

## Why

`post create --post demo` saves the post as `2026-12-08-demo`, and every later command refuses `demo` with `not-found`, though the error already names the one post meant ([issue 45](https://github.com/guillempuche/shorts-studio/issues/45)). Every new user and agent hits this on their second command. `review wait --post demo` is worse: it waits for a post that doesn't exist and says nothing. And an agent asked to make a short from a reel's link finds no documented way to get its audio in, though `source download --url` does it ([issue 46](https://github.com/guillempuche/shorts-studio/issues/46)).

## What Changes

- A slug without its date works on the CLI and over MCP when exactly one post has that name. It becomes the full slug before the command runs.
- Commands that spend, remove or record what can't be undone still need the full slug: a run confirmed with `--yes`, `post archive`, `carousel remove`, `post publish`, `script approve`, `post review`, `attempt pick`, `attempt reject`, `carousel review` and `world pick`. They refuse before any post runs and give the command with the full slug. A dry run, and `audio transcribe`, which needs no `--yes`, take the short name.
- A run that would replace what the post already holds needs the full slug too: its audio (`source import`, `source download`), script, slides (`carousel set`), final video or CapCut export, or its beats' prompts (`beat plan --force`). After a `post create` that failed, the short name may mean an older post. The first audio or script of a new post still takes it.
- A run without `--yes` that would spend ends with the whole command to confirm, with every slug in full, for one post or several.
- A name several posts have is refused with `not-found`, listing them, as today. Archived posts and every brand's posts count.
- The output says which post it was: a line on stderr and a `post` field in `--json` on the CLI, a text line after the result over MCP.
- `post create` and `post fork` say that today's date went in front and whether the short name works.
- `review wait --post` fails when no post has that name, instead of waiting.
- A post with no audio offers `source download --url <url> --post <slug>` beside `source import`, and the make-shorts skill, getting started and architecture describe it. An agent may run it for a link the user gives; downloading a saved collection stays the user's.
- `source import` given the link itself, an agent's likely first try, says it's a link and gives that command filled in. `clip import`, `image import` and `post finalize` refuse a link as one too, instead of looking for it as a path.

## Out of scope

- Near matches and typos: only the exact name after the date counts.
- `--day` and `--in-stage`: they already pick posts by their full slug.
- Folder names, `post.json` and the date in front of new slugs.
- Offering `source download` over MCP.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: which names a command takes for a post, what the output says about it, what `post create` says, and the first step of a post with no audio.

## Impact

- `packages/usecases/src/post-names.ts` (new), `post-store.ts`, `operations/index.ts`, `operations/post.ts`, `operations/post-fork.ts`, `operations/review.ts`, `manifest/user-decisions.ts`, `operation.ts`, `confirm.ts`, and `needsFullSlug` in the operations that replace what a post holds
- `apps/cli/src/cli.ts`, `apps/cli/src/review-serve.ts`, `apps/mcp/src/mcp.ts`
- The make-shorts skill, `docs/getting-started.md`, `docs/architecture.md`, `CHANGELOG.md`
- `--json` gains fields and loses none.
