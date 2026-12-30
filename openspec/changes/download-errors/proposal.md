# Say why a video couldn't be downloaded

Builds on: nothing

## Why

When `source download --url` fails, it says only that the link couldn't be downloaded, with a list of common causes. yt-dlp said which one it was ("login required", "this video is private"), and that line is dropped. A collection's download already shows it. An agent that reads the error can only guess.

## What Changes

- **The error carries yt-dlp's own lines,** for one link as for a collection.
- **A download that finished without audio says so,** instead of passing off a warning as the reason.
- **Links in those lines lose what can be a secret:** a login, and everything after the `?`, where platforms sign their media links.

Not part of this change: downloading over MCP, retrying, updating yt-dlp.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: what a failed `source download` says.

## Impact

- Code: `operations/source-download.ts`, `packages/providers/src/yt-dlp.ts`.
- `docs/architecture.md`. No format or setting changes, and nothing costs more.
