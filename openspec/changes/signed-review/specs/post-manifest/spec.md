## ADDED Requirements

### Requirement: Verdicts from the review page SHALL count like attempt pick and reject

A signed submission on the review page SHALL record picks and rejections exactly as `attempt pick` and `attempt reject` do, each verdict line in `history.jsonl` naming the page (`via: "page"`). Several beats' verdicts MAY be signed together.

#### Scenario: Picks on the page

- **WHEN** the user picks attempts on beats 2 and 6 on the review page and confirms with a passkey
- **THEN** beats 2 and 6 show the picked attempts
- **AND** `history.jsonl` gets two verdict lines, each with `via: "page"`

### Requirement: Decisions SHALL record where they came from

Every approval, review, verdict and signed edit SHALL record where it came from as `via` (`terminal` or `page`; `source` already means generated or imported on history lines), its time and, from the page, the enrolled passkey's id and the batch it was signed in. Records made before this change carry no `via`. `post show` SHALL show where the post's latest decisions came from.

#### Scenario: Two routes on one post

- **WHEN** the script was approved in the terminal and the draft reviewed on the page
- **THEN** `post show` lists the approval as `terminal` and the review as `page`
