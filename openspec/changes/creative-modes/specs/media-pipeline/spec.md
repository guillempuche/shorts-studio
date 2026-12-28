## MODIFIED Requirements

### Requirement: Reference pictures SHALL be part of what the user approves

A beat's characters and the hash of each of their reference pictures SHALL be part of the approved script, and a run SHALL send exactly the approved pictures, plus, for a beat that continues from the one before, that beat's current image. Changing a beat's characters SHALL need `script approve` again, an approved picture that is gone or changed SHALL stop the run with `needs-approval` before anything is reserved, and an image made from other references SHALL be out of date.

#### Scenario: A new angle added

- **WHEN** a picture is added to a character that an approved beat names
- **THEN** `image generate` still sends only the approved pictures, and `post show` says the new one goes once the user approves again

#### Scenario: An approved picture changed by hand

- **WHEN** an approved picture's file is overwritten
- **THEN** `image generate` fails with `needs-approval`, naming the file, and nothing is reserved

#### Scenario: A continuing beat

- **WHEN** beat 4 continues from beat 3 and names an approved character
- **THEN** `image generate` sends the character's approved pictures and beat 3's current image, and nothing else

## ADDED Requirements

### Requirement: A beat SHALL be able to continue from the beat before

`beat set` SHALL take `continues` (true or false) per beat. A continuing beat SHALL send the previous beat's current image as one of its reference pictures. Beat 0 SHALL refuse it with `usage`. Changing `continues` SHALL need `script approve` again.

#### Scenario: Turning it on for one beat

- **WHEN** `beat set --post p --beat 4 --continues true` runs on an approved script
- **THEN** beat 4 continues from beat 3 and the script waits for the user's approval again

#### Scenario: The first beat

- **WHEN** `beat set` sets `continues` on beat 0
- **THEN** it fails with `usage` and saves nothing

### Requirement: The user SHALL approve the link, not the picture

The approved script SHALL record which beats continue, not the hash of the previous beat's image. A run SHALL send the previous beat's image as it is when the run starts, without a new approval when that image changes.

#### Scenario: A new pick on the earlier beat

- **WHEN** the user picks another attempt for beat 3 and beat 4 continues from it
- **THEN** `image generate` makes beat 4 again from the new image without asking for approval

### Requirement: A continuing beat SHALL go out of date with the beat before

A continuing beat's image SHALL record the hash of the image it continued from, and SHALL be out of date when the previous beat's current image differs. Being out of date SHALL pass down the chain, one beat at a time, as each is made again.

#### Scenario: A reroll at the start of a chain

- **WHEN** beats 3, 4 and 5 continue one from another and beat 2 is rerolled
- **THEN** beat 3 is out of date, and beats 4 and 5 go out of date once beat 3 is made again

### Requirement: A run SHALL make a chain in beat order

A run that makes or resumes a beat SHALL also make the beats that continue from it, even when `--beat` names only the first, except a beat that shows a clip and wasn't named, or one that shows an imported image and isn't rerolled. It SHALL make each continuing beat only after the one before has its image, never in parallel. When an earlier beat fails, the later ones SHALL be skipped, named in the result, with nothing reserved for them.

#### Scenario: Naming only the first beat

- **WHEN** `image generate --beat 3 --reroll --yes` runs and beats 4 and 5 continue from beat 3
- **THEN** beats 3, 4 and 5 are made, in that order

#### Scenario: The earlier beat fails

- **WHEN** beat 3 fails at the provider and beats 4 and 5 continue from it
- **THEN** beats 4 and 5 are reported as skipped, and no money is reserved for them

### Requirement: A run SHALL make an out-of-date earlier beat first

A run that makes a continuing beat whose earlier beat is out of date SHALL make that earlier beat first, so a picture that no longer fits its own beat is never sent.

#### Scenario: The earlier beat is out of date

- **WHEN** `image generate --beat 4 --dry-run` runs, beat 4 continues from beat 3, and beat 3's prompt changed
- **THEN** it counts beats 3 and 4, naming beat 3 as needed by beat 4

### Requirement: A chain SHALL never pay for a beat its dry run didn't count

When a run finds, while it runs, a beat to pay for that its plan didn't count, it SHALL stop with `needs-confirmation` before reserving anything for it.

#### Scenario: A free resume changes the next beat

- **WHEN** `image generate` runs without `--yes`, its dry run cost nothing because beat 3 only resumes a saved request, and the fetched image puts beat 4 out of date
- **THEN** the run stops before reserving for beat 4, with `needs-confirmation`

### Requirement: The dry run SHALL count the whole chain

`image generate --dry-run` SHALL count every beat a run would make, including continuing beats that go out of date because an earlier beat in the same run is made or fetched again, and earlier beats made because a later one needs them, and SHALL name those beats. Each continuing beat SHALL be priced with the previous image among its pictures.

#### Scenario: Rerolling the start of a chain

- **WHEN** `image generate --beat 3 --reroll --dry-run` runs and beats 4 and 5 continue from beat 3
- **THEN** it estimates 3 images and names beats 4 and 5 as following beat 3

### Requirement: Continuity SHALL step aside where it can't be sent

A continuing beat SHALL be made without the previous image, with a warning naming the beat, when the model takes no reference pictures, when its approved pictures already fill the model's limit or the previous image would pass the size limit for reference pictures, or when the previous beat shows a clip the user imported or has no image. It SHALL NOT fail the run, and an image made so SHALL stay current whatever model the next run uses.

#### Scenario: A model without references

- **WHEN** a post with continuing beats is generated with a model that takes no references
- **THEN** every beat is made from its prompt alone and the result warns that continuity was not sent

#### Scenario: The beat before shows the user's footage

- **WHEN** beat 3 has an image but shows a clip the user imported, and beat 4 continues from it
- **THEN** beat 4 is made without beat 3's image, since it isn't what's on screen, and the result says so

### Requirement: An imported picture SHALL not be sent as continuity

A continuing beat whose previous image was imported SHALL be made without it, with a warning: an imported picture reaches a provider only as an approved picture of a world or a character.

#### Scenario: The beat before shows an imported picture

- **WHEN** beat 3's image was imported and beat 4 continues from it
- **THEN** beat 4 is made without beat 3's image, and the warning says to add that picture to the world or a character to send it

### Requirement: Continuity SHALL stop where the world changes

A continuing beat whose world differs from the previous beat's SHALL be made without the previous image, so one look doesn't leak into another. This SHALL be reported in the result and on the board, not as a warning.

#### Scenario: A dream beat in a daylight post

- **WHEN** beat 5 is in `dream`, beat 4 in `daylight`, and beat 5 continues
- **THEN** beat 5 is made without beat 4's image
- **AND** beat 6, back in `daylight`, is made without beat 5's image too

### Requirement: A storyteller post SHALL continue by default

When `beat plan` plans a storyteller post, every beat after the first SHALL continue from the one before. In other modes no beat SHALL continue unless set. `beat set` SHALL change it in any mode.

#### Scenario: Planning a storyteller post

- **WHEN** `beat plan` cuts a storyteller post into 12 beats
- **THEN** beats 1 to 11 continue from the beat before, and beat 0 doesn't
