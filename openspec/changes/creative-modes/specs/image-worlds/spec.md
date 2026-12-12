## ADDED Requirements

### Requirement: Looks SHALL be offered on the post's own opening

`world offer --post <slug> --name <a>,<b>[,<c>]` SHALL draw the post's beat 0 prompt once in each named world, 2 to 3 worlds, with each world's model unless `--model` is given. It SHALL need no approved script, and SHALL refuse a post whose beat 0 has no prompt.

#### Scenario: Three looks for a new story

- **WHEN** `world offer --post grandma --name daylight,dream,ink --yes` runs on a post with prompts but no approval
- **THEN** beat 0 is drawn once in each of the three worlds

#### Scenario: One world only

- **WHEN** `world offer` names one world, or four
- **THEN** it fails with `usage` before reserving anything

### Requirement: Offering looks SHALL spend like any image

`world offer` SHALL take `--dry-run`, need `--yes`, reserve through the ledger as the post's spend under every cap including the per-post cap, and resume a request already sent at no cost. An offer already drawn with the same prompt, world, pictures, model and seed SHALL be skipped.

#### Scenario: Asking twice

- **WHEN** `world offer` runs again with the same worlds and nothing changed
- **THEN** it draws nothing and spends nothing

### Requirement: An offer SHALL become an attempt of the opening beat

Each image an offer draws SHALL be recorded as an attempt of beat 0, tagged with its world. Once the user picks a world for the post and approves the script, `image generate` SHALL use that world's offer as beat 0's image while its prompt, seed, pictures, world and model still match.

#### Scenario: The picked look is already paid for

- **WHEN** the user picked `dream` from an offer and approved the script without changing beat 0
- **THEN** `image generate --dry-run` does not count beat 0

### Requirement: Picking a look SHALL be the user's

Picking which offered world a post uses SHALL be a decision recorded on the review page or with `world pick --post <slug> --name <world>` in the user's terminal, and SHALL set the post's world. No MCP tool SHALL record it. A post whose world changes after approval SHALL need approval again.

#### Scenario: An agent tries to pick

- **WHEN** `world pick` runs with stdin that isn't a terminal, or with an agent's marker set
- **THEN** it refuses with `needs-approval` and the post's world doesn't change
