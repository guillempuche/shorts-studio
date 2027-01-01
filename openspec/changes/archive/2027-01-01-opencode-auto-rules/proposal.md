# Fewer questions in OpenCode, and the right ones

Builds on: nothing

## Why

T3 Code's Auto asks before every command and edit of an OpenCode session, and nothing in `opencode.jsonc` can stop it. Whoever clicks yes all day stops reading, and the question about a paid step goes by with the rest. OpenCode's terminal is the opposite: it doesn't ask even before a push to `main`.

## What Changes

- **A shared plugin answers the everyday questions.** `auto-rules`, from ai-standards, pinned to a commit. It asks before what is hard to undo, in T3 Code and in the terminal. OpenCode 1.x ignores it.
- **A model looks again** at the shell commands that would run, and can only add a question. It is Jev, through the TypeSafe or OpenRouter login of whoever has one. Without a login nothing is sent.
- **Our own questions say why.** `auto-rules` leaves a question that has a reason, so a paid step still asks however it is written.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: everyday calls run without a question on OpenCode 2.x, and paid steps, releases and the user's decisions stay as they were.

## Impact

- Changed: `opencode.jsonc`, `scripts/opencode-rules.ts` and its test, `docs/getting-started.md`.
- Shell commands of people with a TypeSafe or OpenRouter login in OpenCode leave their computer.
