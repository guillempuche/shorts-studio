# Spec Delta

## ADDED Requirements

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
