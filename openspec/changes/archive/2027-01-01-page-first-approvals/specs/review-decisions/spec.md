# Spec Delta

## ADDED Requirements

### Requirement: Opening the page SHALL lead to waiting for the decision

`review serve` SHALL give, with its address, a `since` and the next step: `review_wait` with that `since` and the post or day it serves, or `since` alone for several posts or a stage. Its note SHALL say to send the user the address first. Beside it, marked `or`, SHALL go `post_show`, for a decision made elsewhere. A wait that runs out SHALL give both, with its own `since`.

#### Scenario: A user quicker than the agent

- **WHEN** an agent calls `review_serve`, the user approves, and the agent then calls the `review_wait` it was given
- **THEN** the wait ends at once with the approval and the post's next steps

#### Scenario: Still deciding

- **WHEN** `review_wait` runs out over MCP
- **THEN** it says `pending`, and its first step is `review_wait` with the same post and the `since` to go on from

#### Scenario: Approved in the terminal instead

- **WHEN** the user runs `script approve` in their terminal while the agent waits, and says so
- **THEN** the step marked `or` is `post_show` with the post, which gives what comes after the approval

#### Scenario: One of today's posts decided

- **WHEN** a wait for today's posts ends with a decision on one of two
- **THEN** it gives that post's next steps, and `review_wait` with the new `since` for the other

#### Scenario: An app that shows a message only when the turn ends

- **WHEN** the agent ends its turn after sending the address, and the user writes back once they decided
- **THEN** the step marked `or` is `post_show`, which gives what they recorded and what comes next

#### Scenario: Two posts at once

- **WHEN** `review_serve` runs with two posts
- **THEN** its first step is `review_wait` with only `since`, and the other is `post_list`

### Requirement: The page SHALL be opened only for posts that exist

`review serve` SHALL fail with `not-found`, serving nothing new, when `--post` names a post that doesn't exist, and SHALL suggest the one meant as other commands do.

#### Scenario: A pasted link

- **WHEN** an agent calls `review_serve` with a link as `post`
- **THEN** it fails with `not-found`, and its step is the tool `post_list`
