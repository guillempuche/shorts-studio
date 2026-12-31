## ADDED Requirements

### Requirement: A decision in the terminal SHALL be recorded only on what the user was asked about

When what a decision is about changes while the terminal asks, `post review`, `carousel review`, `attempt pick` and `world pick` SHALL record nothing and fail with `stale`, saying what changed, what to look at and the command to decide again. A post archived meanwhile SHALL be refused too. A change to anything else, such as a note or the copy, SHALL NOT stop the decision.

#### Scenario: The draft is rendered again while the terminal asks

- **WHEN** the user runs `post review --decision approve`, the agent renders the draft again, and the user then says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`
- **AND** it says to watch the new draft, then decide again

#### Scenario: The new draft isn't recorded yet

- **WHEN** a render has put its video in place of the draft, but not recorded it, and the user says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`

#### Scenario: Notes typed with the command

- **WHEN** `post review` or `carousel review` is refused this way, and the user typed notes with it
- **THEN** it says they weren't kept

#### Scenario: A note arrives while the terminal asks

- **WHEN** a note is taken on the review page while `post review` asks, and the user says yes
- **THEN** the decision is recorded, and the note waits for the next review

#### Scenario: A marked beat is cut again

- **WHEN** the user runs `post review --decision fix --animate 1` and beat 1 is cut again before they say yes
- **THEN** nothing is recorded and no beat is marked

#### Scenario: A slide's picture changes

- **WHEN** a slide's picture on disk changes while `carousel review` asks
- **THEN** nothing is recorded, and it exits 1 with `stale`

#### Scenario: Another image arrives

- **WHEN** the user runs `attempt pick` and the beat gets another image before they say yes
- **THEN** the picked attempt is the beat's image, and the other stays in the post's history

#### Scenario: The picked image no longer fits its beat

- **WHEN** the attempt's beat is gone, or has another prompt, before the user says yes to `attempt pick`
- **THEN** it exits 1 with `conflict` and says why, instead of asking for the same pick again

### Requirement: A draft SHALL be reviewed only while its video is the one recorded

`post review` SHALL refuse, with `stale`, a draft whose video on disk isn't the one the post records: before it asks the user, and again before it records.

#### Scenario: A render was stopped before it recorded its video

- **WHEN** the draft's video on disk isn't the one recorded, and the user runs `post review`
- **THEN** it exits 1 with `stale` without asking them
- **AND** it says to wait for the render, or run `draft render --force` if none is running, then decide

## MODIFIED Requirements

### Requirement: A decision SHALL ask the person outside the shell

Once the terminal and marker checks pass, the user's decisions SHALL ask the person once per run, however many posts it names, and only once every one of them is at its question or has failed: on macOS outside an SSH session in a system dialog, else for `yes` typed in the terminal. Declined, or after 5 minutes, it SHALL fail with `needs-approval` and record nothing.

#### Scenario: The person declines

- **WHEN** the user runs `script approve` in their terminal and cancels the dialog
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: Approving a day at once

- **WHEN** the user runs `post review --day today --decision approve` on three posts
- **THEN** they are asked once, with the command naming the three posts and the decision

#### Scenario: One of the day's drafts changes meanwhile

- **WHEN** that question is open and the third post's draft is rendered again before the user says yes
- **THEN** the first two are approved, and the third fails with `stale`

#### Scenario: Warnings come before the question

- **WHEN** the last of the three drafts plays someone else's sound
- **THEN** its warning is printed before the user is asked

#### Scenario: Notes from the review page

- **WHEN** the user runs `post review` on a post with notes waiting from the review page
- **THEN** the notes are listed first, and the question shows them
- **AND** in a batch, that post is asked on its own

#### Scenario: A mistyped attempt

- **WHEN** the user runs `attempt pick` with an id the post doesn't have
- **THEN** it fails with `not-found` without asking them

#### Scenario: Over SSH

- **WHEN** the user runs `post review` over SSH
- **THEN** it asks for `yes` in the terminal instead of a dialog
