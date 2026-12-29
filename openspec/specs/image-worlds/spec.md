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

`world sample --name <a>[,<b>…]` SHALL draw each world's test scenes, or those `--scene` names, spend under `worlds/<name>` through the ledger and every cap like `image generate`, take `--dry-run`, and keep its images in `worlds/<name>/samples/` with their model, seed and cost. The next run with that scene SHALL fetch a request sent and not yet fetched, and skip a scene already sampled with the same inputs unless `--reroll`. A world without test scenes SHALL be refused.

#### Scenario: Comparing two worlds before using them

- **WHEN** `world sample --name daylight,dream --dry-run` runs and each has 2 test scenes
- **THEN** it estimates 4 images and spends nothing

#### Scenario: Interrupted after sending

- **WHEN** a sample run stops after its request was sent and runs again
- **THEN** it fetches that image and reserves nothing new for it

#### Scenario: A world without test scenes

- **WHEN** a client calls `world_sample` on a world that has none
- **THEN** it fails with `usage`, and its step is `world_add` with that world's name and its scenes to fill in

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

### Requirement: A broken world SHALL be repairable without editing its file

`world add --repair show` SHALL save nothing and name what a repair keeps, renames and drops. `--repair save` SHALL keep every valid field and the reference pictures, rename a misspelt field whose value fits, drop the rest, and first copy the broken file beside it, never over another copy. With no valid style it SHALL save nothing until one is given. Without `--repair`, `world add` SHALL refuse a broken file.

#### Scenario: A misspelt field and a bad value

- **WHEN** `worlds/dream.json` holds `stile`, a valid avoid list and the grade `sepia`, and `world add --name dream --repair show` runs
- **THEN** it says `stile` becomes `style` and `draft.grade` is dropped, with its value and the grades it takes
- **AND** the file is as it was, and the result's step is the same call with `save` and the repair's hash, for after the user's yes

#### Scenario: Saving the repair

- **WHEN** that step runs
- **THEN** `worlds/dream.json` holds the style and the avoid list, and can be used
- **AND** its reference pictures are the same, and the broken file's exact bytes are in the copy the result names

#### Scenario: A file that isn't JSON

- **WHEN** the file is cut off mid-way and `--repair show` runs
- **THEN** the result has the file's text and says that nothing in it could be kept
- **AND** its step is `show` again, with a style to fill in and the other fields read from the text

#### Scenario: A file that isn't UTF-8

- **WHEN** a world's file was saved as Latin-1 with an accented letter in its style
- **THEN** every command that reads it says it isn't saved as UTF-8, and a repair keeps nothing of it
- **AND** `show` returns its text with each lost character marked, and its step says to ask the user for those words

#### Scenario: A byte order mark

- **WHEN** a good world's file starts with a UTF-8 byte order mark
- **THEN** it's read as any other, and there's nothing to repair

#### Scenario: A long value

- **WHEN** a dropped value has 350 characters
- **THEN** the change quotes all of it

#### Scenario: Two mistakes, one after the other

- **WHEN** a world is repaired, broken in another way and repaired again
- **THEN** both broken files are kept

#### Scenario: Nothing to repair

- **WHEN** `--repair show` runs on a world that can be used
- **THEN** it says there's nothing to repair, and gives no step
- **AND** with flags the world doesn't have, it returns the world as saved and says they weren't applied

#### Scenario: No file to repair

- **WHEN** `--repair show` runs for a world with no file
- **THEN** it fails with `usage`, and its step is `world_add` with a style to fill in

#### Scenario: A file that can't be opened

- **WHEN** `--repair save` runs on a file it has no permission to read
- **THEN** it fails, changing nothing, and its first step is by `user`: making the file readable

### Requirement: A repair SHALL save only what was shown

`--repair show` SHALL return the world as it would be, what the repair means for images, approvals, drafts and covers, and a hash of the file, the resulting fields and the pictures added. `--repair save` SHALL take it as `--repair-hash`, and refuse without it or when any of the three differs, saving nothing and giving the `show` call with the same flags.

#### Scenario: The file changes between the two calls

- **WHEN** a repair is shown, the file is edited, and the repair is saved with the hash `show` gave
- **THEN** it fails with `conflict`, writes nothing, and its step is the same call with `show`

#### Scenario: A flag the user never saw

- **WHEN** a repair is shown, then saved with its hash and a `--style`, `--grade` or `--refs` that `show` didn't have
- **THEN** it fails with `conflict`, writes nothing, and its step is `show` with that flag

#### Scenario: A repair nobody was shown

- **WHEN** `--repair save` runs without `--repair-hash`
- **THEN** it fails with `usage`, saving nothing, and its step is the `show` call

#### Scenario: The same save twice

- **WHEN** a repair is saved and the same call runs again
- **THEN** it succeeds, says there's nothing to repair, and changes nothing

#### Scenario: What a repair means for posts

- **WHEN** the world of an approved post with images is repaired with another style
- **THEN** no image is made again and the approval holds
- **AND** its draft is out of date only if the repaired draft hints aren't the ones it was made with

### Requirement: A repair SHALL be shown whole before it can be saved

While the style is missing or the provider doesn't offer the model, `--repair show` SHALL give no hash, and its step SHALL be `show` again with what's missing to fill in.

#### Scenario: A model the provider doesn't offer

- **WHEN** the broken file also names such a model, and `--repair show` runs
- **THEN** its steps are `models_list`, then `show` with a model to fill in, the note naming the one refused

#### Scenario: Filling in the style

- **WHEN** a file with no style is shown, and its step runs with a style
- **THEN** the result has the whole world with that style, and its step is the save

### Requirement: A sample run SHALL draw only the scenes it names

`world sample --scene <n>[,<n>…]` SHALL limit the run to those test scenes of every world named, numbered from 0 as in its results and picture labels. A scene left out SHALL NOT be drawn, paid for, counted in the estimate or listed as planned or missing. Every command the run suggests to sample again SHALL name the same scenes and model, and after a reroll only the scenes not redrawn yet. Without `--scene`, every scene is in the run.

#### Scenario: One scene of a world

- **WHEN** `cartoon` has 2 test scenes and `world sample --name cartoon --scene 0 --dry-run` runs
- **THEN** it plans and estimates scene 0 alone
- **AND** its next step is the real run, with `scene` `0` and `yes`

#### Scenario: The same scene of several worlds

- **WHEN** `world sample --name daylight,dream --scene 1 --yes` runs
- **THEN** scene 1 is drawn in each world, and the results and labels say scene 1

#### Scenario: Drawing one scene again

- **WHEN** both scenes of `cartoon` are drawn and `world sample --name cartoon --scene 1 --reroll --yes` runs
- **THEN** only scene 1 is drawn again, with a seed none of its samples used
- **AND** scene 0's picture is kept, and comes back when it's sampled

#### Scenario: A run that couldn't send

- **WHEN** a run limited to scene 0 gets no answer to its request
- **THEN** the command its error gives to run again names scene 0, and the model and `--reroll` if they were given

### Requirement: A paid picture of a scene left out SHALL be named

A request already sent for a scene that `--scene` leaves out SHALL stay saved, not fetched. The dry run and the result SHALL say that its picture is paid for and waiting, with the call that fetches it at no cost.

#### Scenario: A request waiting for a scene left out

- **WHEN** scene 1's request was sent and not fetched, and `world sample --name cartoon --scene 0` runs
- **THEN** scene 1's request isn't fetched, and the result says its picture is paid for and waiting
- **AND** `nextSteps` holds `world_sample` with `scene` `1`, which fetches it at no cost

### Requirement: A scene a world doesn't have SHALL be refused

A `--scene` value that isn't the number of a test scene of every world named SHALL fail with `usage` before anything is reserved or sent, saying which scenes each world named has, with their numbers and texts. Its `nextSteps` SHALL hold a dry run for each world, with the scenes left to fill in where the world lacks one.

#### Scenario: Counting from one

- **WHEN** `dream` has one test scene and a client calls `world_sample` with `{ name: "dream", scene: "1" }`
- **THEN** it fails with `usage`, naming scene 0 and its text, and nothing is spent

#### Scenario: One of the worlds has fewer scenes

- **WHEN** `daylight` has 2 scenes, `dream` has 1, and `world sample --name daylight,dream --scene 1 --yes` runs
- **THEN** it fails naming `dream` and its scene, and `daylight` isn't drawn either
- **AND** its steps are a dry run of `daylight` with scene 1, and one of `dream` alone with the scene to fill in

#### Scenario: Not a scene number

- **WHEN** `--scene` gets `dog park`, `1.5`, `-1` or an empty value
- **THEN** it exits 2 and nothing is reserved or sent
