## ADDED Requirements

### Requirement: The review page SHALL show a board of the post's beats

For each beat the page SHALL show its words on screen, its moment and motion, its world, its reference pictures (and the beat it continues from), every attempt with the current one marked, and its frame in the draft when one is rendered. It SHALL update itself like the rest of the page and SHALL write nothing but notes and signed decisions.

#### Scenario: A beat with two attempts

- **WHEN** beat 3 has two attempts and the second is current
- **THEN** the board shows both images under beat 3, the second marked as current

#### Scenario: The agent makes beat 4 again

- **WHEN** `image generate` makes beat 4 while the board is open
- **THEN** the new attempt appears under beat 4 without reloading the page

### Requirement: The board SHALL speak the post's mode

On a storyteller post the board SHALL name moments, motion and continuity in plain words and keep model names, seeds and hashes out of view. On creator and explorer posts it SHALL use the CLI's own words and show the model and cost of each attempt.

#### Scenario: The same beat in two modes

- **WHEN** beat 0 is a `hook` with `push-slow` and is shown on a storyteller post and on a creator post
- **THEN** the storyteller board says "opening" and "slow zoom in", and the creator board says `hook` and `push-slow` with the model and cost

### Requirement: The page SHALL offer the looks a post was drawn in

When a post has offers and no look picked, the inbox SHALL list it once as waiting for a look, not its offers as beat 0's unjudged attempts. Its review SHALL show the offers side by side with each world's name and cost. Picking one SHALL be a decision signed with the passkey, and SHALL set the post's world.

#### Scenario: Offers in the inbox

- **WHEN** a post has three offers on beat 0 and no look picked
- **THEN** the inbox has one entry for that post, waiting for a look, and no entry for beat 0's attempts

#### Scenario: Picking a look

- **WHEN** the user taps the `dream` offer and confirms with Touch ID
- **THEN** the post's world is `dream`, recorded as the user's decision from the page

#### Scenario: Picking without a signature

- **WHEN** a request picks a look without a passkey assertion
- **THEN** the post's world doesn't change and the response says a passkey is needed
