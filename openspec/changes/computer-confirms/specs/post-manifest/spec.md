## MODIFIED Requirements

### Requirement: Decisions SHALL record where they came from

Every approval, review, verdict and page edit SHALL record its time and where it came from as `via` (`terminal` or `page`; `source` already means generated or imported on history lines). From the page it SHALL also record the batch and, as `passkey`, the enrolled passkey's id, or `computer` when the Mac confirmed it. Records made before this change carry no `via`. `post show` SHALL show where the post's latest decisions came from.

#### Scenario: Two routes on one post

- **WHEN** the script was approved in the terminal and the draft reviewed on the page
- **THEN** `post show` lists the approval as `terminal` and the review as `page`

#### Scenario: Confirmed by the Mac

- **WHEN** the user approves a script on the page with Touch ID and no passkey enrolled
- **THEN** `post.json` records the approval as `via: "page"` with `passkey: "computer"` and its batch
