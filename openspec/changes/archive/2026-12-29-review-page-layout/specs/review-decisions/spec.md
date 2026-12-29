## ADDED Requirements

### Requirement: The review page SHALL show each post as one card

The page SHALL show each served post as one card holding what waits on it, its draft, a board of its beats and its decisions, in that order, with no second place on the page showing the same post. Cards SHALL come in the order of what the user must do, and a post with nothing waiting SHALL fold to its title and status.

#### Scenario: A post with a draft to review

- **WHEN** a post's draft waits for the user's review
- **THEN** its card plays the draft, lists its beats, and ends with the draft's decision
- **AND** no other part of the page shows that post

#### Scenario: A post with nothing waiting

- **WHEN** a served post has nothing waiting on the user
- **THEN** its card shows only its title and status until the user opens it

### Requirement: The board SHALL take a note per beat beside the beat

The board SHALL list the post's beats in order, each with its picture, its words, a way to play the draft from it, and its own note box. A note typed there SHALL be saved at once as a waiting note on that beat, at the paused moment when the draft is paused inside the beat and else at the beat's first frame, with no beat number typed by the user; the draft's review SHALL take it in as it takes in every waiting note.

#### Scenario: A note on beat 3

- **WHEN** the user types "too dark" in beat 3's note box and saves it, then asks for fixes and confirms
- **THEN** `post show` lists "too dark" waiting on beat 3 as soon as it's saved
- **AND** the review records it as a note on beat 3

#### Scenario: Playing from a beat

- **WHEN** the user plays the draft from beat 2
- **THEN** the draft plays from beat 2's first frame

### Requirement: The review page SHALL ask for confirmation in a dialog and report in place

Before the passkey prompt, the page SHALL list every choice of the batch in a dialog that takes the focus and returns it on close. After a submission, the page SHALL report what was recorded, or why nothing was, in a message that stays until dismissed and is announced to screen readers.

#### Scenario: Confirming two choices

- **WHEN** the user has approved a script and asked for fixes on a draft, and presses Review and confirm
- **THEN** a dialog lists both, with the button that asks for the passkey
- **AND** closing it returns the focus to the button that opened it
