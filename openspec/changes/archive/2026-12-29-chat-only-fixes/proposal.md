# Fixes for people who only chat

Builds on: creative-modes

## Why

Fourteen test conversations gave an agent only the MCP tools and the skills the server publishes, with a person who only chats. The person got stuck on small things: a command that runs another program, looks they never saw, a file in `~/Downloads` that "isn't there", voices without a gender.

## What Changes

- **Commands for the user are whole.** A step, fix or published skill that gives the user a command says `shorts-studio script approve --post …`. Without the name, macOS runs its own `script` program instead. What the agent can run itself, such as `post archive`, is no longer sent to the user's terminal: the agent asks, then runs it.
- **Looks come back as pictures over MCP.** `world_sample` and `world_offer` return what they drew, as `draft_preview` does, and `world offer` names each file. The server sends a small copy after each look's name, since a 2K picture is too big to send with a call, and limits how much one result carries. `world_sample` also returns what was drawn before, at no cost.
- **`~/` works in paths,** which no shell expands over MCP.
- **`voice search` shows each voice's gender,** which the library sends and we dropped.
- **The server's instructions** point to the storyteller skill, and say that transcription can spend without `yes`.

Not part of this change: approving without a terminal, a price before approval, fetching a reel's link over MCP, drawing one test scene of a world, asking which post is meant, and suggesting a misspelt post's name. Finding `shorts-studio` when it isn't on the user's PATH stays with the installer.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: the user's commands, pictures over MCP, paths, voice search and the server's instructions.

## Impact

- `packages/kernel/src/application`: `steps.ts` (`typed`, `userStep`), `inputs.ts` (`fullPath`).
- `packages/usecases/src`: the texts that give the user a command, `operations/world-sample.ts`, `operations/world-offer.ts`.
- `packages/providers/src/elevenlabs.ts`, `apps/mcp/src/mcp.ts`, `apps/cli/src`, `apps/review-page/src/model.ts`.
- `docs/architecture.md`, `CHANGELOG.md`. No change to post.json, spending or who decides.
