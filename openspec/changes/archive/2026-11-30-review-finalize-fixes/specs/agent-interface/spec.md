## ADDED Requirements

### Requirement: Beat notes SHALL be read exactly

`post review --beat-notes` SHALL read each `;`-separated part as a whole beat number, a colon and a note that isn't empty, with spaces allowed around the colon. Any other part SHALL fail the review with `usage`, showing the expected form, and record nothing.

#### Scenario: A part with no colon

- **WHEN** `post review --beat-notes "11"` runs on a post with beats 0 and 1
- **THEN** nothing is recorded
- **AND** it fails with `usage`

#### Scenario: A beat that isn't a whole number

- **WHEN** `post review --beat-notes "1x:too dark"` runs
- **THEN** nothing is recorded
- **AND** it fails with `usage`

#### Scenario: Spaces around the colon

- **WHEN** `post review --beat-notes " 0 : too dark ; 1:wrong face"` runs on a post with beats 0 and 1
- **THEN** beat 0's note is "too dark" and beat 1's is "wrong face"
