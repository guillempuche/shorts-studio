# Spec Delta

## MODIFIED Requirements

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
