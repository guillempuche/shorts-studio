## MODIFIED Requirements

### Requirement: A world's style and avoid list SHALL reach every image model

The beat's world style SHALL be added to its prompt as a sentence after the beat's prompt and its reference lines, before the brand's style. Its avoid list SHALL go the way the models list says the model takes one: in its negative-prompt field, as a "Leave out:" sentence, or not at all. The dry run SHALL say, per model, which way the avoid list goes.

#### Scenario: A model without a negative prompt

- **WHEN** a beat in a world that avoids `text, logo` is made with `flux-schnell`
- **THEN** its prompt ends with the world's style sentence and the brand's suffix, and names neither text nor logo
- **AND** the dry run says the avoid list was left out and suggests describing what the image should show instead

#### Scenario: A model that takes exclusions

- **WHEN** the same beat is made with `gpt-image-2.6`
- **THEN** its prompt ends with "Leave out: text, logo."
- **AND** the dry run says the avoid list went into the prompt as exclusions
