### Changed

- Imported audio is kept in a file of its own (`audio/audio-….m4a`) instead of always `audio/audio.m4a`, and AI voice-overs and music get names of the same kind. New audio no longer deletes the earlier one. Posts you already have work as they are.

### Fixed

- A draft always plays the audio it says it plays, also when you bring in new audio while it's being made. The answer then says that the draft has the earlier audio, and what to do for the new one.
- A new draft that fails leaves the one you had as it was, with its captions and your approval.
- Transcribing no longer mixes up two recordings when the second comes in while the first is transcribed.
- Two audio files imported at the same time no longer get swapped.
- A voice-over or music you paid to make again is the one your post plays. `post history` shows its latest version, and `attempt pick` finds it.
- `post archive` removes every version of a voice-over or music you didn't keep, and never one your post still uses.
