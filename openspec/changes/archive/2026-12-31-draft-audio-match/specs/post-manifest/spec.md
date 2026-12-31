# post-manifest Delta

## ADDED Requirements

### Requirement: An attempt made again SHALL count with its latest take

A voice-over's or music's attempt id comes from what was asked for, so the same asked for again can have another file under one id. `post history` SHALL list that attempt once, with its latest take by time, and `attempt pick` SHALL put that take back. When a run paid for it, the post SHALL play the new take even if the earlier one is still there. An image's id SHALL keep its first line.

#### Scenario: The earlier file is gone

- **WHEN** a voice-over whose file is gone was made again and came out different
- **THEN** `post history` lists it once, with its file there
- **AND** `attempt pick` makes the post play it, with that file's hash

### Requirement: Archiving SHALL go by every take, and spare files in use

`post archive` SHALL remove the file of every take of an attempt that wasn't kept. It SHALL NOT remove a file that the post plays or shows, or that an attempt which stays has too: attempts that came out the same share one file.

#### Scenario: An unkept voice-over made twice

- **WHEN** a post is archived with a voice-over the user didn't keep, made twice with different sound
- **THEN** both files are removed

#### Scenario: Two attempts that share a file

- **WHEN** a rejected attempt and a kept one have the same file, and the post is archived
- **THEN** the file stays
