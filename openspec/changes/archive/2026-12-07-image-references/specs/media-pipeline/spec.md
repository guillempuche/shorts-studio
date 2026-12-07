## ADDED Requirements

### Requirement: A beat SHALL name only characters that have pictures

`beat set` SHALL accept a list of character names per beat and SHALL refuse with `usage`, saving nothing, a name with no reference pictures in the data folder, suggesting the closest name.

#### Scenario: An unknown character

- **WHEN** `beat set` names character "mara" and only "maria" has pictures
- **THEN** it fails with `usage`, suggesting "maria", and saves nothing

### Requirement: Reference pictures SHALL be sent only to models that take them

`image generate` SHALL send a beat's reference pictures with its request, in the field the model declares. For a beat with characters and a model that declares no reference field, it SHALL refuse before reserving anything, naming the models that take references.

#### Scenario: A model without references

- **WHEN** `image generate` runs with `flux-schnell` on a post whose beat 2 names a character
- **THEN** it fails before reserving, naming beat 2 and the models that take references

#### Scenario: More pictures than the model takes

- **WHEN** a beat's approved pictures outnumber the model's `maxPictures`, or pass 8 MB
- **THEN** `image generate` fails with `usage` before reserving, naming the beat

### Requirement: Reference pictures SHALL be part of what the user approves

A beat's characters and the hash of each of their reference pictures SHALL be part of the approved script, and a run SHALL send exactly the approved pictures. Changing a beat's characters SHALL need `script approve` again, an approved picture that is gone or changed SHALL stop the run with `needs-approval` before anything is reserved, and an image made from other references SHALL be out of date.

#### Scenario: A new angle added

- **WHEN** a picture is added to a character that an approved beat names
- **THEN** `image generate` still sends only the approved pictures, and `post show` says the new one goes once the user approves again

#### Scenario: An approved picture changed by hand

- **WHEN** an approved picture's file is overwritten
- **THEN** `image generate` fails with `needs-approval`, naming the file, and nothing is reserved
