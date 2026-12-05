# Characters: the same person or object in every beat

Builds on: nothing

## Why

The image port sends a prompt and a seed, nothing else (`ImageMaker.submit` in `packages/usecases/src/ports.ts`), so a person, mascot or product looks different in every beat. A recurring face is what a series is recognised by, and today only a fixed reference in a model's `options` can work around it, and that sends the same picture with every beat.

## What Changes

- **Characters in the data folder.** `character add --name <name> --file <image>` (more `--file` for more angles) keeps reference pictures under `characters/<name>/`; `character list` shows them. They're the user's content, so they live in the data folder, never in git.
- **A beat names its characters.** `beat set` takes `characters: ["<name>"]` per beat. A name with no pictures is refused before anything is saved.
- **Models say how they take references**, as data in the models list, like clip models' `clip` field: the request field and how many pictures it accepts. A beat with characters needs such a model; with any other, `image generate` refuses before reserving, naming the models that can.
- **References are part of the approval.** The beat's characters and the hash of each reference picture join what `script approve` approves, so adding or changing a picture needs approving again, and an image made from other references is out of date.
- **Sent inline,** like the still `clip animate` sends, so nothing is uploaded elsewhere.
- **Priced by its units.** A model that bills references differently says so in the models list; the estimate covers them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: beats can name characters whose reference pictures go with the image request.

## Impact

- Domain models (`reference` field), `ImageMaker.submit`, `packages/providers/src/fal.ts`, `beat set`, `image generate`, approval hashes, new `character` operations (CLI and MCP; `character add` reads a local file, like `image import`).
- The story-direction skill: when to name a character.

Not part of this change: training LoRAs, face swapping, and references for clip models.
