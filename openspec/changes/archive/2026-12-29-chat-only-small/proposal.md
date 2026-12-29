# Small fixes for people who only chat

Builds on: nothing

## Why

Fourteen test conversations gave an agent only the MCP tools, with a person who only chats. Three small problems are left from them:

- Asked for "just the dog park one", one agent drew and paid for both of a world's test scenes, and another rewrote the look to avoid it: `world_sample` can't draw one scene.
- With two posts, "change the look" made one agent change both without asking.
- A misspelt post name is only answered with "list the posts", while a misspelt world or brand gets a "did you mean".

## What Changes

- **`world sample` takes `--scene`:** the scenes to draw, by the numbers its results and picture labels use. The rest are left out of the run: not drawn, not paid for, not in the estimate, not listed. `--reroll` works on them too, and the commands a run suggests keep them. A scene a world doesn't have is refused, naming those it has. A picture already paid for, of a scene left out, is named with the free call that fetches it.
- **The server's instructions** say to ask which post is meant when it could be several, before changing any. They also say that, for a post's images, voice-over or music, an estimate shown before the script was approved isn't a yes.
- **A misspelt post name,** or one written as people say it ("Grandmas Bakery"), is answered with up to three posts it most likely means and the calls that show them. No command runs on the guess.

Not part of this change: numbering a world's scenes in `world show`, choosing different scenes for each world in one run, and suggestions for a name that can't be a post's, such as `My Post`. The other problems those conversations found (a price before approval, choosing looks, options in chat) have changes of their own.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `image-worlds`: a sample run can be limited to some scenes.
- `agent-interface`: asking which post is meant, and the suggestion for a misspelt post name.

## Impact

- `packages/usecases/src`: `operations/world-sample.ts`, `post-store.ts`.
- `packages/kernel/src/domain/closest.ts`: every name equally close, beside the closest one.
- `apps/mcp/src/mcp.ts`: two sentences of `SERVER_INSTRUCTIONS`.
- `docs/getting-started.md`, `CHANGELOG.md`, and the `verify` skill's walk of the worlds. No change to post.json, the ledger, the caps or who decides.
