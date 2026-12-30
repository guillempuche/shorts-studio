# Warn when a video has someone else's sound

Builds on: nothing

## Why

A draft plays the post's audio, whoever made it. Once approved, that draft goes in the outbox as the video to post, and a storyteller's is the finished video. So a video made over a saved reel's sound can be posted with that sound in it, where an app may mute it or take it down. Today only the agent reads about it, in one note, when someone pastes a link.

## What Changes

- **A draft records whose sound it plays,** and a final video that is that same draft keeps the record.
- **The user is told before they decide:** on the review page's draft card, and in the terminal before `post review` asks.
- **The agent is told** when the sound comes in, when the draft is rendered, in `post show`, and in the step that publishes.
- **The words say what to do:** when posting, turn this video's own sound off and add the original in the app, if the app lets them. That also silences the user's own voice, if it's in the video.
- **`source download --url` passes on the import's warnings,** which it dropped, the one about length included.

Not part of this change: stopping the post, judging rights, checking whether audio marked `mine` really is, and a silent copy of the video.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `post-manifest`: whose sound a draft and a final video play, and the step to publish.
- `media-pipeline`: the warning at import, at the draft and in `post show`.
- `review-decisions`: the warning before the user decides on a draft.

## Impact

- Code: `packages/manifest/src/domain/` (`post.ts`, `borrowed-sound.ts`), the operations `source`, `source-download`, `draft`, `post-show`, `post-review`, `post-publish` and `post`, the review page.
- `post.json` gains two optional fields, so older posts still read. Skills and docs. Nothing costs more.
