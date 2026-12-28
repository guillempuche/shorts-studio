# Spec Delta

## ADDED Requirements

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
