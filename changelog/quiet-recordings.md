### Added

- `source import` warns (`recordingWarning`) when the sound behind your voice is loud enough to make your words hard to follow, or your voice can hardly be heard. It says how to record it better, and the next step asks whether you want to, before the paid transcription. `source download` passes the warning on.

### Fixed

- Speech recorded softly or from far away is as loud in the draft and the CapCut export as an AI voice. `source import` raises it in the post's own copy, and your file stays as it was. Music and speech that was loud enough come in as before, and posts you already have don't change. To raise the sound of an older post, import the recording again: the post is then transcribed and made again from it.
