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

A run that makes a beat SHALL also make the beats that continue from it, even when `--beat` names only the first. It SHALL make each continuing beat only after the one before has its image, never in parallel. When an earlier beat fails, the later ones SHALL be skipped, named in the result, with nothing reserved for them.

#### Scenario: Naming only the first beat

- **WHEN** `image generate --beat 3 --reroll --yes` runs and beats 4 and 5 continue from beat 3
- **THEN** beats 3, 4 and 5 are made, in that order

#### Scenario: The earlier beat fails

- **WHEN** beat 3 fails at the provider and beats 4 and 5 continue from it
- **THEN** beats 4 and 5 are reported as skipped, and no money is reserved for them

### Requirement: The dry run SHALL count the whole chain

`image generate --dry-run` SHALL count every beat a run would make, including continuing beats that go out of date because an earlier beat in the same run is made again, and SHALL name those beats.

#### Scenario: Rerolling the start of a chain

- **WHEN** `image generate --beat 3 --reroll --dry-run` runs and beats 4 and 5 continue from beat 3
- **THEN** it estimates 3 images and names beats 4 and 5 as following beat 3

### Requirement: Continuity SHALL step aside where it can't be sent

A continuing beat SHALL be made without the previous image, with a warning naming the beat, when the model takes no reference pictures, when its approved pictures already fill the model's limit, or when the previous beat has no image (an imported clip). It SHALL NOT fail the run.

#### Scenario: A model without references

- **WHEN** a post with continuing beats is generated with a model that takes no references
- **THEN** every beat is made from its prompt alone and the result warns that continuity was not sent

### Requirement: A storyteller post SHALL continue by default

When `beat plan` plans a storyteller post, every beat after the first SHALL continue from the one before. In other modes no beat SHALL continue unless set. `beat set` SHALL change it in any mode.

#### Scenario: Planning a storyteller post

- **WHEN** `beat plan` cuts a storyteller post into 12 beats
- **THEN** beats 1 to 11 continue from the beat before, and beat 0 doesn't
