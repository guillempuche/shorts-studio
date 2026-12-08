## MODIFIED Requirements

### Requirement: A dry run SHALL spend nothing

With `--dry-run`, or without `--yes` on a CLI command that needs it (`yes` over MCP), a spending command SHALL report what it would make, the estimated cost, and whether the real run could go ahead: the keys it would call the provider with are set, and the estimate fits the caps, counting what a batch dry run planned for earlier posts. When it couldn't, it SHALL name what stops it. It SHALL change nothing. Transcription SHALL take a dry run, but SHALL NOT need `--yes` or `yes`.

#### Scenario: Without --yes

- **WHEN** `image generate` runs without `--yes`
- **AND** its estimate is above $0 and fits the caps
- **THEN** it prints the estimate
- **AND** it exits 3

#### Scenario: A transcription dry run

- **WHEN** `audio transcribe --dry-run` runs on 2 minutes of audio
- **THEN** it prints the price of 2 minutes
- **AND** nothing is reserved or sent

#### Scenario: A dry run that wouldn't fit

- **WHEN** `image generate --dry-run` estimates more than is left of today's cap
- **THEN** its result says the estimate doesn't fit
- **AND** it names `caps.dailyUsd`
- **AND** it exits 0

#### Scenario: A dry run without the key

- **WHEN** `FAL_KEY` isn't set
- **AND** `image generate --dry-run` would send or fetch a request
- **THEN** its result says the real run can't go ahead, stopped by `missing-key`
- **AND** it names `FAL_KEY`
- **AND** it exits 0

### Requirement: The CLI SHALL ask for --yes only when the run could go ahead

Without `--yes` on the CLI, or `yes` over MCP, a spending command that needs it SHALL fail with `needs-confirmation` only when its dry run could go ahead. When it couldn't, it SHALL fail as the real run would: `over-budget` past a cap, `missing-key` without a key, `failed` on a setting. A run whose estimate is $0, such as one that only fetches saved requests, SHALL NOT need `--yes`, and SHALL run for real.

#### Scenario: Without --yes, over a cap

- **WHEN** `image generate` runs without `--yes`
- **AND** its estimate would pass today's cap
- **THEN** it fails with `over-budget` and exits 4
- **AND** nothing is reserved or sent

#### Scenario: Only saved requests to fetch

- **WHEN** every beat without an image has a saved request
- **AND** `image generate` runs without `--yes`
- **THEN** the images are fetched and saved
- **AND** no new request is sent
- **AND** it exits 0
