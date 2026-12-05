## ADDED Requirements

### Requirement: A fetched image SHALL never be dropped

Every saved request a run fetches SHALL be kept as an attempt, whatever the run planned for its beat: it's paid for.

#### Scenario: A request for an earlier prompt

- **WHEN** a run fetches beat 3's saved request and beat 3's image already fits the plan
- **THEN** the fetched image is kept as an attempt beside it

### Requirement: A try SHALL be resumed, not paid again

A request sent by `image generate --try` SHALL be saved like any other, with its model, seed and experiment, and SHALL change neither the beat's image nor its seed. The next run SHALL fetch it first at no cost. It SHALL become the beat's image only when a run without `--try` planned exactly its image (the same prompt, model and seed); otherwise it stays beside the beat's image.

#### Scenario: A try cut short

- **WHEN** `image generate --beat 3 --model flux-dev --try` is stopped after its request was sent, and runs again
- **THEN** the saved request is fetched at no cost and recorded as a try
- **AND** beat 3's image and seed are unchanged

#### Scenario: A plain run asks for the tried image

- **WHEN** a try of the default model on beat 3, which has no image, is cut short, and `image generate --beat 3` runs
- **THEN** the saved request becomes beat 3's image, and nothing new is sent

### Requirement: Fetching a saved try SHALL keep it a try

Every fix and next step that fetches a saved try SHALL name `--try` with its model, and `--reroll` when it was sent with the beat's next seed. `--try` SHALL refuse a beat whose own request, not a try's, is paid for and not fetched, naming that request's free fetch.

#### Scenario: Rerolling a beat with a saved try

- **WHEN** `image generate --beat 3 --reroll` runs while a flux-dev try of beat 3 is saved and not fetched
- **THEN** it fails with `conflict`, naming `image generate --beat 3 --model flux-dev --try`

#### Scenario: A cap reached during tries

- **WHEN** a cap stops a `--try` run part-way
- **THEN** the tries already sent finish and are saved
- **AND** the `over-budget` error names each saved try by beat and model
