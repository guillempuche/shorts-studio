## MODIFIED Requirements

### Requirement: Later steps SHALL check outputs against the post's own inputs

Next steps and the commands that use an output SHALL count it as out of date when the post's own inputs changed since it was made: the audio for a transcript, the transcript (or the audio, for music) for beats, and a beat's prompt or seed for its image. A new provider, model, brand style or world style SHALL NOT make them redo paid work, and a plain `image generate` SHALL make no image `post show` counts as current.

#### Scenario: A new image model

- **WHEN** `config.json` names another image model after a post's images were made
- **THEN** `post show` doesn't send the post to `image generate`
- **AND** a plain `image generate` makes nothing
- **AND** `draft render` renders with the images the post has

#### Scenario: A new brand style

- **WHEN** the brand's `imagePrompt.suffix` changes after a post's images were made
- **THEN** a plain `image generate` makes nothing, and `--reroll` makes the chosen beats again

#### Scenario: New audio

- **WHEN** new audio is imported into a post that has a transcript
- **THEN** the transcript counts as out of date

## ADDED Requirements

### Requirement: A post SHALL record the world of each image

`post.json` SHALL record the post's world and any beat's own world, and the script's approval SHALL record each beat's world and the hashes of the world pictures it covered. Each image attempt SHALL record the world it was made in, its style line and avoid list as sent, and the hashes of the world's reference pictures it carried.

#### Scenario: An attempt made in a world

- **WHEN** beat 2 is made in `dusk`
- **THEN** its attempt in `history.jsonl` names `dusk` and the style and avoid list that went with it
