# A pasted link starts something new

Builds on: price-before-approval, chat-only-small

## Why

People paste a link to a reel or TikTok they like and say "make me one like this". Today the agent gives them a `source download` command. In two test chats with someone who only chats, they got stuck there. It's also the wrong start: most want something in that spirit, not someone else's sound.

## What Changes

- **The agent asks what they liked** (the look, the music, the pace or the words), only what they haven't said yet, then writes a new script, in a new post when this one already has its story.
- **For that very sound, a file.** They add the sound in the app when posting, or save the video in its app and say where the file is.
- **The download command stays in the terminal.** `source import` on the CLI still gives it, last. Over MCP no answer or tool description names it; the skill does, for someone who says they use a terminal.
- **`source download --url` brings one item.** A link to a list downloaded all of it, and used one.

Not part of this change: downloading over MCP, reading or watching the reel for them, saved collections.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: what `source import` answers to a link, a new post's note, and how much `source download --url` brings.

## Impact

- Code: `operations/source.ts`, `operations/post.ts` (one note), `packages/providers/src/yt-dlp.ts`.
- The make-shorts and storyteller skills, `docs/architecture.md`, `docs/getting-started.md`.
- No format or setting changes, and nothing costs more.
