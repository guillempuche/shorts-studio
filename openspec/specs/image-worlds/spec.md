# image-worlds Specification

## Purpose

Worlds give a post's pictures a named look, apart from its brand, so one post can move between looks and the same look can be reused, sampled and compared across posts.

## Requirements

### Requirement: A world SHALL be a checked file in the data folder

A world SHALL be `worlds/<name>.json` in the data folder, with a lowercase name of letters, digits and dashes. It SHALL hold a style line, and MAY hold an avoid list, a preferred image model, up to 4 reference pictures in `worlds/<name>/` and 1 to 3 test scenes. A key the World schema doesn't know SHALL be refused. `world check` and `doctor` SHALL name every world whose file breaks the schema or names a model the provider doesn't offer.

#### Scenario: A hand-edited world with a typo

- **WHEN** `worlds/dusk.json` holds the key `avoyd`
- **THEN** `world check` fails naming `dusk` and the key
- **AND** `doctor` lists the same problem

#### Scenario: Too many reference pictures

- **WHEN** `world add --name dusk --refs a.jpg,b.jpg,c.jpg,d.jpg,e.jpg` runs
- **THEN** it fails with `usage`, saving nothing, and says a world takes at most 4

### Requirement: A beat's world SHALL be chosen from the beat, then the post

A beat SHALL use its own `world` when set, else the post's world. `post create` SHALL record `--world`, else the brand's `defaultWorld`, as the post's world. With no world, the prompt SHALL get the brand's `imagePrompt.suffix` as before. A world name with no file SHALL be refused by `post create` and `beat set`, saving nothing and suggesting the closest name.

#### Scenario: One beat in another world

- **WHEN** the post's world is `daylight` and `beat set --beat 5 --world dream` runs
- **THEN** beat 5's request carries `dream`'s style and every other beat carries `daylight`'s

#### Scenario: No worlds at all

- **WHEN** no world is set on the beat, the post or the brand
- **THEN** each prompt ends with the brand's suffix, as it did before worlds

#### Scenario: A misspelt world

- **WHEN** `post create --post demo --world dayligt` runs and `daylight` exists
- **THEN** it fails with `usage`, creates nothing, and suggests `daylight`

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

### Requirement: A world's preferred model SHALL be used unless one is named

`image generate` SHALL use the beat's world's preferred model when the run names no `--model`, else the configured model. A run whose beats would use several models SHALL estimate each beat at its own model's price.

#### Scenario: Two worlds, two models

- **WHEN** beats 0–3 use a world that prefers `flux-3.1` and beats 4–9 use the configured `flux-schnell`
- **THEN** the dry run prices beats 0–3 at flux-3.1 and beats 4–9 at flux-schnell

### Requirement: A beat's world and its pictures SHALL be approved with the script

`script approve` SHALL cover each beat's world and the reference pictures of every world in use. A beat moved to another world after approval SHALL need approval again. A world picture added, changed or removed after approval SHALL stop the run with `needs-approval` before anything is reserved. World pictures SHALL go only to models that take references; `post show` SHALL list them before approval.

#### Scenario: A new picture after approval

- **WHEN** a picture is added to the post's world after the script was approved
- **THEN** `image generate` refuses with `needs-approval` and names the world and the picture

#### Scenario: A model without references

- **WHEN** a world has reference pictures and its beats are made with a model that takes none
- **THEN** it fails before reserving, naming the world and the models that take references

#### Scenario: Another world after approval

- **WHEN** `beat set --beat 3 --world dream` runs after the script was approved
- **THEN** `post show` says the world of beat 3 changed and the script needs approving again
- **AND** once approved again, `image generate` makes beat 3's image in `dream`

### Requirement: Editing a world SHALL keep the approval and the paid images

A change to a world's style, avoid list or preferred model SHALL NOT undo the script's approval or make paid images out of date, and a plain `image generate` SHALL NOT make them again. `post show` SHALL name the beats made with the world's older text or another model and offer `image generate --beat <n> --reroll --dry-run`.

#### Scenario: A new style line

- **WHEN** the style of the post's world changes after its images were made
- **THEN** the images stay current, the script stays approved, and a plain `image generate` makes nothing
- **AND** `post show` names those beats and offers the reroll dry run

### Requirement: Worlds SHALL be made from flags, a kept image or a notes table

`world add` SHALL take every field of the file as flags. `world from --post <slug> --beat <n>` SHALL make a world from the beat's current attempt: its world style and model, and its image as a reference picture only when that model takes references, else saying which models do. `world import --file <md>` SHALL make one world per row of a Markdown table with name and style columns, and optional avoid and model.

#### Scenario: From a kept image on a model with references

- **WHEN** `world from --post demo --beat 2 --name dusk` runs on a beat made with `flux-3.1`
- **THEN** `dusk` prefers `flux-3.1`, keeps that attempt's style text, and holds the image as a reference picture

#### Scenario: From a kept image on a model without references

- **WHEN** the beat was made with `flux-dev`
- **THEN** `dusk` prefers `flux-dev` and keeps the style, holds no picture, and the output names the models that take references

#### Scenario: A table with a bad row

- **WHEN** `world import` reads a table whose third row has no style
- **THEN** it saves no world and names row 3

### Requirement: A world SHALL be sampled on its own test scenes

`world sample --name <a>[,<b>…]` SHALL draw each world's test scenes, spend under `worlds/<name>` through the ledger and every cap like `image generate`, take `--dry-run`, and keep its images in `worlds/<name>/samples/` with their model, seed and cost. A request sent and not yet fetched SHALL be fetched on the next run, and a scene already sampled with the same inputs SHALL be skipped unless `--reroll`. A world without test scenes SHALL be refused.

#### Scenario: Comparing two worlds before using them

- **WHEN** `world sample --name daylight,dream --dry-run` runs and each has 2 test scenes
- **THEN** it estimates 4 images and spends nothing

#### Scenario: Interrupted after sending

- **WHEN** a sample run stops after its request was sent and runs again
- **THEN** it fetches that image and reserves nothing new for it

### Requirement: Worlds SHALL be compared like models

`image generate --try --world <a>,<b>` SHALL make one image per world beside each chosen beat's current one, refusing a world whose pictures the post hasn't approved. `attempt report --by world` SHALL count attempts, kept attempts and spend per world. `post report --world <name>` SHALL list only posts with a beat in that world.

#### Scenario: Which world gets kept

- **WHEN** beat 0 is tried in `daylight` and `dream` and the user picks the `dream` attempt
- **THEN** `attempt report --by world` counts one kept attempt for `dream`
- **AND** beat 0 is now in `dream`, which the user approves before its next image

### Requirement: The CLI SHALL ship only neutral example worlds

The CLI SHALL ship 2 or 3 example worlds with no brand, place, person or model in them. `world add --from-example <name>` SHALL copy one into the data folder.

#### Scenario: Starting from an example

- **WHEN** `world add --from-example soft-daylight --name daylight` runs
- **THEN** `worlds/daylight.json` holds the example's fields
