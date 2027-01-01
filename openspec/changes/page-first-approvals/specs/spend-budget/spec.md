# Spec Delta

## MODIFIED Requirements

### Requirement: A dry run SHALL price a post before its approval

`image generate`, `audio voice` and `audio music` with `--dry-run` SHALL price a post whose script the user hasn't approved, or that changed since, as it is now. The result SHALL say the real run waits for the approval, and its next steps SHALL lead to it, never to the paid run. The dry run SHALL send nothing, reserve nothing and change nothing in the post.

#### Scenario: Images before the approval

- **WHEN** `image generate --dry-run` runs on a post with 10 beats and an unapproved script
- **THEN** it gives the price of 10 images and exits 0
- **AND** it says the real run waits for the approval
- **AND** the first step is `review_serve` with the post, by `agent`, where the page can confirm, and then `shorts-studio script approve --post <slug>`, by `user`
- **AND** the post and the ledger are as they were

#### Scenario: A voice-over before the approval

- **WHEN** `audio voice --dry-run` runs on an unapproved script that names a voice
- **THEN** it gives the price of each piece
- **AND** its first step is the user's approval

#### Scenario: A voice changed after the approval

- **WHEN** the script's voice was changed in the brand after the approval and `audio voice --dry-run` runs
- **THEN** it gives the price with the voice as it is now
- **AND** its first step leads to the approval again, on the review page where that can confirm, not to the paid run

#### Scenario: A cap in the way

- **WHEN** the script isn't approved and the estimate is more than is left of today's cap
- **THEN** the dry run gives the price and says it doesn't fit
- **AND** its first step is the user's, naming `caps.dailyUsd`, and the approval comes after it

### Requirement: Only a dry run asked for SHALL go ahead without the approval

Without the approval, a paid run SHALL fail with `needs-approval`, with or without `--yes` (`yes` over MCP). A dry run that only stands in for a missing `--yes` SHALL fail the same way, never with `needs-confirmation`. Nothing SHALL be sent, reserved or written to the post, and images already paid for SHALL NOT be fetched.

#### Scenario: No yes and no approval

- **WHEN** a client calls `image_generate` with `{ post: <slug> }` on an unapproved post
- **THEN** it fails with `needs-approval`, and its steps ask for the user's approval, on the review page first where that can confirm

#### Scenario: A yes without the approval

- **WHEN** a client calls `image_generate` with `{ post: <slug>, yes: true }` on an unapproved post
- **THEN** it fails with `needs-approval` and nothing is sent or reserved

#### Scenario: A prompt changed while the beat before is made

- **WHEN** `beat set` changes the prompt of beat 1, which continues from beat 0, while `image generate` makes beat 0
- **THEN** the run keeps beat 0's image and fails with `needs-approval`
- **AND** nothing is sent or reserved for beat 1

#### Scenario: The refusal asks for the price first

- **WHEN** a paid run is refused because the script isn't approved
- **THEN** its fix and its step say to tell the user the price first, with the same command and `--dry-run`
