## ADDED Requirements

### Requirement: Verdicts from the review page SHALL count like attempt pick and reject

A signed submission on the review page SHALL record picks and rejections exactly as `attempt pick` and `attempt reject` do, each verdict line in `history.jsonl` naming the page as its source. Several beats' verdicts MAY be signed together.

#### Scenario: Picks on the page

- **WHEN** the user picks attempts on beats 2 and 6 on the review page and confirms with a passkey
- **THEN** beats 2 and 6 show the picked attempts
- **AND** `history.jsonl` gets two verdict lines, each naming the page as its source

### Requirement: A post SHALL record the world of each image

`post.json` SHALL record the post's world and any beat's own world. Each image attempt SHALL record the world it was made in, its style line and avoid list as sent, and the hashes of the world's reference pictures it carried.

#### Scenario: An attempt made in a world

- **WHEN** beat 2 is made in `dusk`
- **THEN** its attempt in `history.jsonl` names `dusk` and the style and avoid list that went with it

### Requirement: Decisions SHALL record where they came from

Every approval, review, verdict and signed edit SHALL record its source (`terminal` or `page`), its time and, from the page, the enrolled passkey's id and the batch it was signed in. `post show` SHALL show the source of the post's latest decisions.

#### Scenario: Two routes on one post

- **WHEN** the script was approved in the terminal and the draft reviewed on the page
- **THEN** `post show` lists the approval as `terminal` and the review as `page`
