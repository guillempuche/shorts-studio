# A draft always matches its record

Builds on: nothing

## Why

A draft records whose sound it plays and what it was made from, and later steps trust that record. It can be false today. `source import` puts every audio at `audio/audio.m4a`, so audio imported while a render waits for its turn is what the draft plays, under the record of the earlier one: someone else's sound can pass as the user's own. A transcription has the same gap, two imports at once can swap their files, and AI voices and music are written over the take before. `draft render` also replaces its captions before it renders, and its video before it records it, so a render that fails or stops leaves an approved draft with other captions, or another video.

## What Changes

- **Every finished audio file gets a name from its content,** and is never written over: imported audio, AI voice-overs and AI music. A render or a transcription reads the audio it recorded, whenever it opens the file.
- **A draft's video, its captions and its record change together,** once the render is done. If any of it fails, the earlier draft, its captions and its review stay as they were.
- **So do a transcript and its record.**
- **`draft render` says when other audio came in while it rendered:** the draft plays the earlier one, and the next steps go on with the new one.
- **The same voice-over or music made again counts with its latest take** in `post history` and `attempt pick`, and `post archive` removes every take of one that wasn't kept, never a file still in use.
- **A take just paid for is the one that plays.** Before, when its pieces were gone and the joined file wasn't, the post kept the earlier one.

Not part of this change: stopping a render whose post changed, removing replaced audio from disk, a warning of its own for the user, and a slow transcription of earlier audio that ends after the new one's.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: where audio is kept, and what a draft and a transcript record.
- `post-manifest`: the takes of one attempt, and what archiving removes.

## Impact

- Code: `packages/usecases/src/audio/audio-file.ts` (new), the operations `source`, `audio`, `audio-voice`, `audio-music`, `draft` and `lifecycle`, `updatePost` and `attemptsOf` in the manifest, `replaceTogether` in the kernel.
- `post.json` keeps its shape. Posts from before read as they are, and an older version reads the new ones: both follow the path in `post.json`.
- Replaced audio stays on disk, about 1.5 MB a minute, as images and AI voices do. Nothing costs more.
