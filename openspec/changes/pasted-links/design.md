# Design

## Context

In the test chats the agent gave the command before `source import` had refused anything: it had read it in the skill, the tool's description and a new post's note. All of them change, not only the refusal.

## Decisions

- **Leave the command out over MCP** rather than mark it "only with a terminal". An agent that sees a command offers it. `RunMode.via` tells the two apart.
- **The same steps for every `origin`.** Agents often leave it as `mine`, which the first step of a new post fills in, so the question covers both and the file step says to use `others`.
- **A new post when this one has a script or audio.** `script set` would replace the script, or the story is already in the audio.
- **`--playlist-items 1`** rather than `--no-playlist`, which only covers a video that is part of a list, not a link to the list itself.

## Risks

- A storyteller's approved draft is the finished video, so someone else's sound would stay in it. The skill and the steps tell the agent not to use it there; no code refuses it.
