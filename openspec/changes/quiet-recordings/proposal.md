# Make a quiet recording as loud as an AI voice

Builds on: nothing

## Why

AI voice-overs are set to −14 LUFS, the loudness the project aims for. A person's own recording keeps the level it came in with. One at −43 LUFS gave a draft at −43, which is hard to hear on a phone, and no step said so. Many people record on a phone, from a distance or speaking softly, and they shouldn't need to know what loudness is.

## What Changes

- **`source import` raises speech that is too quiet** to the loudness of an AI voice. Nothing needs asking or setting. The draft and the CapCut export play that same file.
- **The background limits the raise.** It stops where the room's noise would come too close to the voice.
- **Speech that is already loud enough, and music, come in exactly as before.** So does a clip's own sound on a beat.
- **A new `recordingWarning`** says, when the recording comes in, that the background is so loud, or the voice so faint, that recording again would sound better. The first next step asks the person about it, before the paid transcription.

Out of scope: taking noise out, turning loud recordings down, mending a clipped one, warning about audio imported before this, and raising one part of a recording more than another.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: how loud imported speech is, what stops the raise, what stays as it was, and the warning.

## Impact

- Code: `packages/domain/src/audio` (the numbers and the two rules), `packages/kernel` (the `MediaTools` port), `packages/providers` (measuring and raising with ffmpeg), `packages/usecases` (`source import`, `source download`).
- `post.json` doesn't change. Posts, drafts and approvals from before stay as they are. Importing a quiet recording again gives new audio, so its transcript, beats and draft are made again.
- An import of speech reads the file once more, and twice when it raises it. Nothing costs money.
