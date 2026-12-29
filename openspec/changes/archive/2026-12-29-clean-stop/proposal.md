# Stopping the review page never cuts a decision in half

Builds on: signed-review

## Why

The review page's server runs apart from the program that started it, so stopping the program doesn't wait for it. A stop while the page records a confirmed batch can leave some of its choices saved and others not, and no line in `events.jsonl`, so `review wait` never hears of it. Over MCP the page also keeps the process running after the chat app has gone, still able to record.

## What Changes

- **A stop waits for the batch being recorded.** Ctrl-C, SIGTERM or a chat app that closes leaves all of it, or none of it.
- **The submission's event is part of the batch.** When it can't be written, the posts go back to how they were, and "Nothing was recorded" is true.
- **Over MCP the page ends with its server.** Closing the chat app closes the page it started.
- **No false "Nothing was recorded".** When the page gets no answer, it says the choices may be recorded or not.

Not part of this change: confirming with Touch ID (`computer-confirms`), and saying the page has closed while nobody confirms, which comes with it. A process killed outright (SIGKILL, a power cut) can still leave part of a batch.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-decisions`: what a stop leaves behind, and how long the page lives. The capability comes from `signed-review`, which is archived first.

## Impact

- Code: `apps/cli/src/review-serve.ts`, `main.ts`, `packages/usecases/src/review-page/apply.ts`, `events.ts`, and the page (`apps/review-page/src/api.ts`, `App.tsx`).
- No format, command or setting changes.
