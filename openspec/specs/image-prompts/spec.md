# image-prompts Specification

## Purpose

How the text of an image request is put together from a beat's prompt, its characters, its world and the brand, so that every model gets one described scene, with a role for each reference picture, in the way its maker's guide asks for.

## Requirements

### Requirement: An image prompt SHALL be sentences with the beat's prompt first

An image request's prompt SHALL start with the beat's prompt as written, then the reference lines, then the world's style and then the brand's style, each as its own sentence ending in a full stop. A beat with no references, no world and no brand style SHALL send exactly its prompt.

#### Scenario: A beat in a world with a brand style

- **WHEN** a beat's prompt is "a lighthouse at dusk", its world's style is "soft pastel light" and the brand's suffix is "35mm film"
- **THEN** the prompt sent is "a lighthouse at dusk. Style: soft pastel light. 35mm film."

#### Scenario: Nothing to add

- **WHEN** a beat with no characters, no world and no brand style is made
- **THEN** the prompt sent is the beat's prompt unchanged

### Requirement: Each reference picture SHALL be given its role in the prompt

When a beat sends reference pictures, the prompt SHALL number them in the order they are sent, starting at 1. Each character SHALL get one line naming its picture numbers and its name, saying to keep how they look and not to redesign them. The world's pictures SHALL get one line saying to take only their light, colour and texture, not what they show.

#### Scenario: A character and a world picture

- **WHEN** beat 2 names "maria", who has 2 approved pictures, in a world with 1 approved picture
- **THEN** the prompt says images 1–2 show maria, keeping how she looks
- **AND** says image 3 sets the look only: its light, colour and texture

#### Scenario: A model without references

- **WHEN** a beat with no characters is made with a model that takes no pictures
- **THEN** the prompt has no reference lines

### Requirement: A character's traits SHALL be restated in every beat that names it

A character MAY carry traits, one short description of what never changes, set by `character add --name <n> --traits "…"`, removed by `--traits ""`, and shown by `character list`, which names a broken `character.json` without failing. Every beat that names the character SHALL add the traits to its reference line. Changing traits SHALL NOT undo the script's approval or make paid images out of date.

#### Scenario: Traits added after images were made

- **WHEN** `character add --name maria --traits "woman in her 60s, short grey hair, green raincoat"` runs on a post whose images exist
- **THEN** the next image of a beat naming maria repeats those words in maria's line
- **AND** the existing images stay current and the script stays approved

### Requirement: A world's avoid list SHALL go the way its model takes it

The models list SHALL say, per image model, how it takes an avoid list: in a negative-prompt field, as an exclusion sentence, or not at all. An exclusion sentence SHALL be "Leave out: " and the list. For a model that takes none, the list SHALL be left out of the request. The dry run SHALL say per model which way it went.

#### Scenario: GPT Image and Nano Banana

- **WHEN** a beat in a world that avoids `text, logos` is made with `gpt-image-2.6` or `nano-banana-3`
- **THEN** its prompt ends with "Leave out: text, logos."

#### Scenario: FLUX

- **WHEN** the same beat is made with `flux-3.1`
- **THEN** its prompt names neither text nor logos
- **AND** the dry run says the avoid list was left out and suggests describing what the image should show instead

### Requirement: Prompt wording SHALL be checked without refusing

`beat set`, `world add` and `world check` SHALL warn, and still save, about a prompt or style holding a quality tag ("masterpiece", "best quality", "8k", "highly detailed", "ultra-realistic"), a "no …" or "without …" phrase when that model takes no exclusions, or a beat prompt longer than the advised length of the image model in use. Each warning SHALL name the beat or world, the words and what to write instead.

#### Scenario: A quality tag in a beat prompt

- **WHEN** `beat set` saves beat 4 with "masterpiece, a fox in snow"
- **THEN** it saves the prompt and warns that "masterpiece" adds nothing, naming beat 4

#### Scenario: Negative wording in a world's style

- **WHEN** `world check` reads a world made with `flux-3.1` whose style is "warm light, no people"
- **THEN** it passes and warns about "no people", suggesting a description such as "an empty street"

#### Scenario: Negative wording for a model that reads exclusions

- **WHEN** the same world is made with `nano-banana-3`
- **THEN** `world check` passes without a warning about "no people"
