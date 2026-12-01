# Review and finalize fixes

## Why

An analysis of the Effect code found two places where the CLI and MCP record something other than what the user meant:

- `post review --beat-notes` read a part with no colon, or a beat that isn't a whole number, as a note on another beat. `"11"` became beat 1 with the note "11", and `"1x:too dark"` became beat 1. The note then lands on the wrong beat of the user's review, with no warning.
- `post finalize` copied the new video over `final.*` before it checked the post again under its lock. When another command published or archived the post in between, the command refused, but the final video had already been replaced while `post.json` kept the old hash.

## What Changes

- **Beat notes are read exactly.** Each part is a whole beat number, a colon, then a note that isn't empty. Spaces around the colon are allowed. Anything else fails with `usage`, as an unreadable note does today.
- **A refused finalize leaves the final video alone.** The new video is copied to a temporary file of its own in the post's folder. It is renamed over `final.*` only inside the locked update, once the post still allows it. On a refusal, a failure or Ctrl-C, the temporary file is removed.

Not part of this change: the order `--parallel` batches print in. It could only go wrong if a post used up its 2048-step turn halfway through a few print calls, which no command comes near.
