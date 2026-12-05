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

### Requirement: Reference pictures SHALL be part of what the user approves

A beat's characters and the hash of each of their reference pictures SHALL be part of the approved script. Changing either SHALL need `script approve` again, and an image made from other references SHALL be out of date.

#### Scenario: A new angle added

- **WHEN** a picture is added to a character that an approved beat names
- **THEN** `post show` asks for the user's approval before that beat's image is made again
