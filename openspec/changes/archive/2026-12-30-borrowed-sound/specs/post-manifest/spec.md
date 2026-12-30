# post-manifest Delta

## ADDED Requirements

### Requirement: A video SHALL record whose sound it plays

`draft render` SHALL record on the draft the hash and origin of the audio it played. `post finalize` SHALL copy that record to the final video when the file is the draft, by hash. The video's sound SHALL be judged by that record, or, while the post holds that same audio, by the origin it has now. A draft with no record, from before this, SHALL count as playing the post's audio. A final video that isn't the draft SHALL be judged as unknown.

#### Scenario: The user's own audio comes in after the draft

- **WHEN** a draft was rendered over audio with origin `others`, and other audio with origin `mine` is imported
- **THEN** that draft still counts as playing someone else's sound
- **AND** the next draft doesn't

#### Scenario: The sound was the user's all along

- **WHEN** a draft was rendered over audio with origin `others`, and the same file is imported again with origin `mine`
- **THEN** the draft no longer counts as playing someone else's sound, with no new render

#### Scenario: A final video edited elsewhere

- **WHEN** a draft plays someone else's sound and `post finalize` gets another file
- **THEN** the final video gives no warning about its sound

### Requirement: The step to publish SHALL say when the video plays someone else's sound

While a final video plays someone else's sound and isn't published on every platform, the note of the step that publishes SHALL say what the user can do about it when posting.

#### Scenario: One platform still to come

- **WHEN** a storyteller's approved draft, over a saved reel's sound, is finalized and published on TikTok
- **THEN** the note of the step for another platform says so

#### Scenario: Nothing left to post

- **WHEN** that video is published on Instagram, TikTok and YouTube
- **THEN** no step's note says so
