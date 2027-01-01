# Spec Delta

## MODIFIED Requirements

### Requirement: The import SHALL name the right next step

On a post exported for Midjourney, with its script approved and no AI clip being made, an import's next step SHALL be the user's: make in Midjourney the beats that have a prompt and nothing to show. A paid image not yet fetched SHALL come first, and its beat SHALL NOT be sent to Midjourney. When fetching it would or may also pay for a new image, that step SHALL be a dry run and say so. Otherwise the next step SHALL be the post's own, as `post show` gives it.

#### Scenario: A paid image is waiting

- **WHEN** beat 0's download is imported while beat 1's paid image waits to be fetched and beat 2 has nothing
- **THEN** the first step fetches beat 1 alone, and the next ones send only beat 2 to Midjourney

#### Scenario: Fetching would also pay

- **WHEN** beat 1's paid image waits, beat 2 continues from beat 1 and has nothing, and beat 0's download is imported
- **THEN** the first step is a dry run that says it may pay, and its estimate names beat 2

#### Scenario: The next beat shows a Midjourney picture

- **WHEN** beat 0's paid image waits, and beat 1, which continues from beat 0, gets its Midjourney download
- **THEN** the first step fetches beat 0 at no cost, and beat 1 keeps its picture

#### Scenario: Only a paid image is left

- **WHEN** an import leaves no beat to make in Midjourney and beat 1's paid image waits
- **THEN** the next step is the post's own, once

#### Scenario: The script changed since its approval

- **WHEN** an import runs after a prompt was edited and not approved again
- **THEN** its next steps ask for the user's approval, on the review page first where that can confirm, not for an export that would be refused

#### Scenario: A near-miss placed by hand

- **WHEN** `image import --file F --beat 0` runs on an exported post whose beat 2 has nothing
- **THEN** its next step sends beat 2 to Midjourney, not to a paid `image generate`
