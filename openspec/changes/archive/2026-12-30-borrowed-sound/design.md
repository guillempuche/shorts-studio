# Design

## Context

`post.audio.origin` says who made the audio now in the post. The video may be older: new audio can come in after the draft, and a final video may be edited elsewhere. Clips from others are always silent and music under a voice is always made by AI, so the post's audio is the only way in for someone else's sound.

## Decisions

- **Record the audio's hash and origin on the draft,** not a yes or no. `draft render` skips a draft whose inputs didn't change, and the origin isn't one of them, so a yes or no would stay wrong once the user says the sound is theirs. While the post still holds that same audio, its origin as it is now counts.
- **A final video keeps the record only when it's the draft, by hash.** What another file plays can't be known, so it gets no warning.
- **A draft from before this change is judged by the audio there is now,** and its final video records that audio. It's a guess when other audio came in since, but no guess would mean no warning.
- **The person is told where they decide,** the draft's card and the terminal, not in the Mac's own window: that one has room only for what is being recorded.
- **One place per answer.** A field carries the warning while the draft is still to be approved or finished, a new draft of a finished post included. For the finished video the publishing step's note does, while a platform is still to come.
- **The words name no app and no button.** What apps let people do with an uploaded video's sound was read in guides, not tried.

## Risks

- Audio marked `mine` by mistake gives no warning. The import asks who made it, and the skills say when it's `others`.
- Someone whose own voice is in the same audio would silence themselves by following the advice. The words say so, and the skills give the way out.
