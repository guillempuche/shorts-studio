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

`script approve` SHALL cover each beat's world and the reference pictures of every world in use. A beat moved to another world after approval SHALL need approval again. A world picture added, changed or removed after approval SHALL stop the run with `needs-approval` before anything is reserved; a dry run the caller asked for SHALL price it instead. World pictures SHALL go only to models that take references; `post show` SHALL list them before approval.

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

### Requirement: A pick SHALL take the look last shown

`world pick` and a look picked on the review page SHALL take the picture `world offer` last showed for that world, whichever command or model drew it, and SHALL pay for nothing. A dry run shows nothing, so it SHALL NOT change what a pick takes.

#### Scenario: The opening was drawn by image generate

- **WHEN** `image generate` drew the opening in `daylight`, `world offer` then showed it beside `dream`, and the user picks `daylight`
- **THEN** the opening shows that picture, and nothing is sent or reserved

#### Scenario: One model, another, then the first again

- **WHEN** `daylight` was offered with model A, then B, then A again, and the user picks it
- **THEN** the opening shows A's picture

#### Scenario: A look fetched but not shown

- **WHEN** an offer of `dream` and `ink` also fetches a `daylight` look paid for earlier, and the user picks `daylight`, shown before
- **THEN** the opening shows the `daylight` picture they saw

### Requirement: A look that can't be used SHALL be refused

`world pick` SHALL refuse a world whose look last shown was flagged by the provider's safety checker, or was drawn from another prompt than the opening's, or whose file is gone, and SHALL say which. It SHALL NOT take an older look of that world instead. If a newer look of that world was offered while the user was asked to confirm, it SHALL save nothing.

#### Scenario: Flagged after a good one

- **WHEN** `daylight` was offered with model A, then with model B, whose picture was flagged, and the user picks `daylight`
- **THEN** it's refused, saying the look was flagged, and the post's world doesn't change

### Requirement: The looks to pick SHALL be the same everywhere

Whenever the review page or `post show` lists looks, it SHALL list exactly the worlds `world pick` takes while their pictures are there, each with the look it would take. While they wait for a pick, the page SHALL NOT also list those pictures as attempts to judge, and `attempt pick` SHALL refuse them, pointing to `world pick`.

#### Scenario: After offering one world with two models

- **WHEN** `daylight` was offered with model A, then B, then A again
- **THEN** the review page shows A's picture for `daylight`

#### Scenario: Tried first, then offered

- **WHEN** `image generate --try` drew the opening in `daylight` and `world offer` then showed it
- **THEN** the review page lists that picture once, as a look

### Requirement: An offer SHALL say how to pick

When a real `world offer` showed a look that can be picked, its next steps SHALL include the user's pick, also when the opening already has an image.

#### Scenario: The opening has an image

- **WHEN** an agent offers looks for a post whose opening `image generate` drew
- **THEN** the answer tells it to ask the user to pick one

#### Scenario: Several offers

- **WHEN** `daylight` and `dream` were offered, then `ink` and `dream`
- **THEN** the pick step names `ink` and `dream` in that order, then `daylight` as one from before

### Requirement: What a pick undoes SHALL be said before the looks are paid for

When a dry run of `world offer` leads to a paid run, that step SHALL name the post's look now and say which looks would undo the script's approval, or have pictures already made drawn again at a new cost. The pick step after a real run SHALL say the same. Both SHALL leave out what doesn't apply.

#### Scenario: Another look for an approved post

- **WHEN** a post in `daylight` has an approved script and a picture for beat 1, and an agent runs the dry run for `daylight` and `dream`
- **THEN** the step for the paid run says that picking `dream` needs the script approved again and draws beat 1's picture again, at a new cost

#### Scenario: A picture that carries on from the opening

- **WHEN** beat 1 was drawn from the opening's picture, and the look offered in the post's own world is another picture
- **THEN** the step says that picking it draws beat 1's picture again, with the beats that carry on from it, also when the user had picked beat 1's

#### Scenario: The opening's picture offered as a look

- **WHEN** the look is the picture the opening shows now, in the post's own world
- **THEN** the step names nothing that picking it undoes

#### Scenario: A post with no look yet

- **WHEN** the approved post has no world
- **THEN** the step says that picking any of them needs the script approved again

### Requirement: The steps around a pick SHALL hold once it's made

Once a look was picked, the step for another paid offer SHALL say that the next pick needs the user's terminal, since the page lists none. When a pick would undo the script's approval, the step after it SHALL be `post show`, not the post's steps as they were.

#### Scenario: A second pick

- **WHEN** a look was picked already and an agent runs the dry run for others
- **THEN** the step for the paid run says the user picks in their own terminal

#### Scenario: What follows a pick that undoes the approval

- **WHEN** an approved post in `daylight` was offered `daylight` and `dream`
- **THEN** the step after the pick is `post show`

### Requirement: The look on offer SHALL be told from earlier ones

`world offer`'s description SHALL say that each world has one look to pick, the last shown, and how to go back to an earlier one. `post history` SHALL mark each attempt `world pick` would take now, apart from looks offered before. In the terminal, `world pick` SHALL show the look's model and picture before the user confirms.

#### Scenario: Two models offered in one world

- **WHEN** `daylight` was offered with model A, then B
- **THEN** `post history` marks both as offered, and only B's as on offer

### Requirement: Showing a look SHALL count nothing

An image SHALL count once in every report, as the attempt that was paid for, however often it's offered. Once picked, that attempt SHALL count as kept. `post history` SHALL list it once.

#### Scenario: Reports after picking a look drawn by image generate

- **WHEN** the user picked a look `image generate` drew and `world offer` showed twice
- **THEN** `attempt report` by model and by world counts one attempt for it, kept, at what it cost

### Requirement: Older histories SHALL still read

A history written before showings were recorded SHALL read as it is, and a pick SHALL take the newest look offered in that world.

#### Scenario: Looks offered before updating

- **WHEN** looks were offered with an earlier version and the user picks one after updating
- **THEN** the pick takes that look

### Requirement: Looks SHALL be offered on the post's own opening

`world offer --post <slug> --name <a>,<b>[,<c>]` SHALL draw the post's beat 0 prompt once in each named world, 2 to 3 worlds, with each world's model unless `--model` is given. It SHALL need no approved script, and SHALL refuse a post whose beat 0 has no prompt.

#### Scenario: Three looks for a new story

- **WHEN** `world offer --post grandma --name daylight,dream,ink --yes` runs on a post with prompts but no approval
- **THEN** beat 0 is drawn once in each of the three worlds

#### Scenario: One world only

- **WHEN** `world offer` names one world, or four
- **THEN** it fails with `usage` before reserving anything

### Requirement: An offer SHALL send only the world's own pictures

An offer SHALL send each world's own reference pictures, as `world sample` does, and never a character's: those reach a provider only once the user approves them for the post. When beat 0 names characters, the offer SHALL draw them from the prompt's words alone and say so.

#### Scenario: The opening names a person

- **WHEN** beat 0 names the character `grandma` and `world offer` runs before approval
- **THEN** no picture of `grandma` is sent, and the result says she is drawn from the prompt alone

### Requirement: Offering looks SHALL spend like any image

`world offer` SHALL take `--dry-run`, need `--yes`, reserve through the ledger as the post's spend under every cap including the per-post cap, and resume a request already sent at no cost. An offer already drawn with the same prompt, world, pictures, model and seed SHALL be skipped.

#### Scenario: Asking twice

- **WHEN** `world offer` runs again with the same worlds and nothing changed
- **THEN** it draws nothing and spends nothing

### Requirement: An offer SHALL become an attempt of the opening beat

Each image an offer draws SHALL be recorded as an attempt of beat 0, tagged with its world. Once the user picks a world for the post and approves the script, `image generate` SHALL use that world's offer as beat 0's image while its prompt and pictures still match (the rule for any image the user picked). An offer SHALL never be judged as one of beat 0's attempts: `attempt pick` SHALL refuse it, pointing to `world pick`.

#### Scenario: The picked look is already paid for

- **WHEN** the user picked `dream` from an offer and approved the script without changing beat 0, which names no character
- **THEN** `image generate --dry-run` does not count beat 0

#### Scenario: The picked opening names a person

- **WHEN** the user picked `dream` and beat 0 names an approved character
- **THEN** the offer stays an attempt, and `image generate` makes beat 0 again with the character's pictures

### Requirement: Picking a look SHALL be the user's

Picking which offered world a post uses SHALL be a decision recorded on the review page or with `world pick --post <slug> --name <world>` in the user's terminal, and SHALL set the post's world and record in `post.json` that the user picked it. No MCP tool SHALL record it. A post whose world changes after approval SHALL need approval again.

#### Scenario: An agent tries to pick

- **WHEN** `world pick` runs with stdin that isn't a terminal, or with an agent's marker set
- **THEN** it refuses with `needs-approval` and the post's world doesn't change
