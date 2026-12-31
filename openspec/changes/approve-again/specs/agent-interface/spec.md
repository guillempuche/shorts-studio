# agent-interface Delta

## ADDED Requirements

### Requirement: A run stopped by a changed picture or voice SHALL send the user to the page

When a run needs the script approved again because a picture or a voice changed, its next steps SHALL be `review_serve` with the post, for the agent, then `script approve` in the user's own terminal as the other way. Where the page can't confirm, or the post's video is final, only the terminal's step SHALL be there. A dry run that prices such a post SHALL give the same steps. The fix SHALL ask for the user's approval, never say that the agent may give it.

#### Scenario: On a Mac, over MCP

- **WHEN** `image_generate` refuses since a world's picture is new, on a Mac that can ask its owner
- **THEN** its first step is `review_serve` with the post, and the second is the user's terminal command, marked `or`

#### Scenario: A picture to upload to Midjourney is gone

- **WHEN** `image_export` finds an approved picture missing, on a Mac that can ask its owner
- **THEN** it says to restore it or approve again, and gives the same two steps

#### Scenario: Nothing can confirm on the page

- **WHEN** `audio voice` refuses since the voice changed, with no passkey, on a computer that can't ask
- **THEN** its only step is the user's `script approve`

### Requirement: A try in a world the post doesn't use SHALL NOT ask for an approval

An approval covers only the pictures of worlds that the post's beats are in. A try in another world with pictures SHALL say so and offer to move a beat there, with no step to approve.

#### Scenario: A try in a world the post doesn't use

- **WHEN** `image_generate` with `try` names a world that has pictures and that no beat is in
- **THEN** it refuses, says approving the script can't cover that world, and its step is `beat_set`

## MODIFIED Requirements

### Requirement: The user's decisions SHALL need a terminal or a passkey

`script approve`, `post review`, `attempt pick`, `attempt reject` and `carousel review` SHALL refuse with code `needs-approval`, and record nothing, when stdin isn't an interactive terminal or an agent marker is set: `CLAUDECODE`, `CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED` or `OPENCODE`. Their fix SHALL name the command in the user's own terminal and, when `review.pageDecisions` is on and a passkey is enrolled or the computer can ask its owner, the review page (`review serve`).

#### Scenario: An agent runs an approval

- **WHEN** `script approve` runs with stdin that isn't a terminal
- **THEN** the script stays unapproved
- **AND** the command exits 3 with code `needs-approval`
- **AND** the fix asks the user to run it in their own terminal or to approve on the review page

#### Scenario: A Mac with no passkey

- **WHEN** an agent runs `script approve` on a Mac that can ask its owner, with no passkey enrolled
- **THEN** the fix names the review page too

#### Scenario: An agent with a pseudo-terminal

- **WHEN** `script approve` runs with a terminal and `CLAUDECODE` set
- **THEN** the script stays unapproved
- **AND** the fix asks the user to run it in a terminal outside the agent or to approve on the review page

#### Scenario: A Codex shell

- **WHEN** `script approve` runs with a terminal and `CODEX_SANDBOX` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: An OpenCode shell

- **WHEN** `script approve` runs with a terminal and `OPENCODE` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: The user approves

- **WHEN** the user runs `script approve` in their terminal and confirms
- **THEN** the script is approved
