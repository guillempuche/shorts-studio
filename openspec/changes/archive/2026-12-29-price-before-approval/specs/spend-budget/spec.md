# Spec Delta

## MODIFIED Requirements

### Requirement: Images SHALL be made only from what the user approved

`script approve` SHALL record the script's hash, the audio's hash and every beat's image prompt. `image generate` SHALL refuse with code `needs-approval` while any of them differs from what was approved, and SHALL send nothing; only a dry run the caller asked for SHALL go ahead, to give the price. The only paid calls allowed before approval SHALL be transcription and the looks of `world offer` and `world sample`.

#### Scenario: Script edited after approval

- **WHEN** images are generated
- **THEN** nothing is sent to the provider
- **AND** the fix names `script approve`

#### Scenario: A prompt rewritten after approval

- **WHEN** a beat's prompt changes after the script was approved
- **AND** images are generated
- **THEN** nothing is sent to the provider
- **AND** `next` names `script approve`

#### Scenario: New audio after approval

- **WHEN** new audio is imported after the script was approved
- **THEN** the post is no longer approved

### Requirement: A dry run that can't go ahead SHALL say who clears the way

When a dry run says the real run can't go ahead, its next steps SHALL start with the user's step for what stops it: setting the key it names, deciding about the cap, or fixing the setting it names, followed by the agent's `config_check`. When some chosen beats have requests saved but not fetched and the post is approved, the steps SHALL also offer fetching them, which costs nothing.

#### Scenario: Stopped by a setting

- **WHEN** `image generate --dry-run` can't go ahead because config.json isn't valid
- **THEN** its first step is the user's, naming config.json and the problem
- **AND** a later step is the tool `config_check`, by `agent`

#### Scenario: Stopped by a missing key

- **WHEN** `image generate --dry-run` can't go ahead because `FAL_KEY` isn't set
- **THEN** its first step is the user's, naming `FAL_KEY`, with no tool

#### Scenario: Stopped by a cap, with images already paid for

- **WHEN** beat 2 has a saved request and the new requests would pass today's cap
- **AND** `image generate --dry-run` runs
- **THEN** its first step is the user's, naming `caps.dailyUsd`
- **AND** a later step is the tool `image_generate` with `{ post: <slug>, beat: "2" }`, by `agent`

## ADDED Requirements

### Requirement: A dry run SHALL price a post before its approval

`image generate`, `audio voice` and `audio music` with `--dry-run` SHALL price a post whose script the user hasn't approved, or that changed since, as it is now. The result SHALL say the real run waits for the approval, and its next steps SHALL lead to it, never to the paid run. The dry run SHALL send nothing, reserve nothing and change nothing in the post.

#### Scenario: Images before the approval

- **WHEN** `image generate --dry-run` runs on a post with 10 beats and an unapproved script
- **THEN** it gives the price of 10 images and exits 0
- **AND** it says the real run waits for the approval
- **AND** its first step is `shorts-studio script approve --post <slug>`, by `user`, with no tool
- **AND** the post and the ledger are as they were

#### Scenario: A voice-over before the approval

- **WHEN** `audio voice --dry-run` runs on an unapproved script that names a voice
- **THEN** it gives the price of each piece
- **AND** its first step is the user's approval

#### Scenario: A voice changed after the approval

- **WHEN** the script's voice was changed in the brand after the approval and `audio voice --dry-run` runs
- **THEN** it gives the price with the voice as it is now
- **AND** its first step is the user's approval, not the paid run

#### Scenario: A cap in the way

- **WHEN** the script isn't approved and the estimate is more than is left of today's cap
- **THEN** the dry run gives the price and says it doesn't fit
- **AND** its first step is the user's, naming `caps.dailyUsd`, and the approval comes after it

### Requirement: Only a dry run asked for SHALL go ahead without the approval

Without the approval, a paid run SHALL fail with `needs-approval`, with or without `--yes` (`yes` over MCP). A dry run that only stands in for a missing `--yes` SHALL fail the same way, never with `needs-confirmation`. Nothing SHALL be sent, reserved or written to the post, and images already paid for SHALL NOT be fetched.

#### Scenario: No yes and no approval

- **WHEN** a client calls `image_generate` with `{ post: <slug> }` on an unapproved post
- **THEN** it fails with `needs-approval`, and its step is the user's `script approve`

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

### Requirement: An estimate from before the approval SHALL NOT count as a yes

After the approval, the next step of a paid command SHALL be its dry run again. Over MCP, the `yes` field of `image_generate`, `audio_voice` and `audio_music` SHALL say that an estimate from before the user approved the script doesn't count. The tools that need no approval, such as `world_offer`, SHALL NOT say it. The step that asks for the approval SHALL say that approving spends nothing.

#### Scenario: Approved after hearing the price

- **WHEN** the user approves a script after a dry run gave its price
- **THEN** the next step is the tool `image_generate` with `dryRun: true`, not `yes: true`

#### Scenario: Looks offered before the approval

- **WHEN** the user has seen the estimate of a `world_offer` on an unapproved post
- **THEN** its `yes` field asks for that estimate only, and doesn't mention the approval

### Requirement: A price before the approval SHALL count what approving would send

A dry run on an unapproved post SHALL count the reference pictures that approving it now would let go with each image, and SHALL count a beat whose prompt isn't written yet as one image, with the picture it carries on from. With beats missing altogether, it SHALL fail with `not-found`, giving the price of one image and the post's next step.

#### Scenario: A character with pictures

- **WHEN** a beat of an unapproved post names a character with 3 pictures and its model bills $0.005 per picture
- **THEN** the dry run adds $0.015 to that beat's price
- **AND** the dry run after the approval gives the same total

#### Scenario: Prompts not written yet

- **WHEN** a post has 10 beats, 4 of them with a prompt
- **THEN** the dry run gives the price of 10 images
- **AND** it says 6 beats have no prompt yet, and its next step writes them

#### Scenario: A look not picked yet

- **WHEN** a storyteller post has its prompts, no look picked, and no image on its opening beat, and isn't a fork
- **THEN** the dry run gives the price as the post is now and says the look may change it

#### Scenario: A story not recorded yet

- **WHEN** `image generate --dry-run` runs on a post whose voice-over isn't made
- **THEN** it fails with `not-found`, naming the price of one image
