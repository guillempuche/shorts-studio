# Agents repair a broken world, once the user says yes

Builds on: world-next-step

## Why

Most users make videos by chatting with an agent. When a world's file has a mistake, the only step today is the user's: edit a JSON file by hand, which many of them won't do. `world add` refuses a broken file and says the same, so an agent that has only the MCP tools can't help. For a deleted world, the steps don't say that `world add` can make it again.

## What Changes

- **`world add --repair show|save`,** on the CLI and over MCP. `show` saves nothing and says what a repair keeps, renames and drops. `save` writes it.
- **What's saved is what was shown.** `show` returns a hash of the file, the resulting fields and any new pictures, and `save` refuses without it or when one of them differs. Both say what the repair means for images, approvals and drafts.
- **Ask first.** The next step for a broken world is the agent's: run `show`, tell the user in plain words what's wrong and what would change, and `save` only after their yes in the chat. It isn't one of the decisions that need the user's own terminal.
- **Nothing is lost.** Every valid field and every reference picture stays, each change is named, and the broken file is kept beside the repaired one.
- **A file that isn't JSON, or isn't UTF-8,** has no fields to keep: `show` returns its text, so the agent can read them out of it and show the result before saving. A byte order mark isn't a mistake any more.
- **A deleted world** can also be made again with `world add`, with the style the user says or confirms. `post history` shows the world, the style and the avoid list each image was made with.
- **A file that can't be opened** stays the user's to fix.
- The errors, the plain words of storyteller posts and the skills say the same.

Not part of this change: repairing `brand.json`, `config.json` or `post.json`, restoring a deleted world's pictures, tidying up the kept copies, and a check in code that the user said yes: like every spoken yes, it rests on the agent asking.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `image-worlds`: a broken world can be repaired without editing its file.
- `agent-interface`: the steps for a broken world are the agent's, and a deleted one can be made again.

## Impact

- `packages/domain/src/world-repair.ts` (new): what can be kept of a broken file. `packages/domain/src/plain-words.ts`.
- `packages/usecases/src`: `operations/world.ts`, `worlds.ts`, `posts/world-steps.ts`, `operations/post-history.ts`, `operations/config.ts` (doctor's fix).
- The `make-shorts`, `storyteller` and `verify` skills, `docs/architecture.md`, `docs/getting-started.md`, `CHANGELOG.md`. No change to `post.json`, spending or the user's decisions.
