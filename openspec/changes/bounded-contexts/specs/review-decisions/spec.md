## ADDED Requirements

### Requirement: The review page and its server SHALL share one typed contract

Every answer `review serve` gives the review page, every event of its change stream and everything the page sends SHALL have its type in one contract that both sides are checked against when the code is built. An answer that lacks a field the page needs SHALL fail that check.

#### Scenario: A field renamed on one side

- **WHEN** a change renames a field the page needs in what the server answers, and not in the contract
- **THEN** the type check fails, naming the route or the function that answers it

## MODIFIED Requirements

### Requirement: Stopping SHALL leave a batch whole

When the program serving the review page stops while a batch is being recorded, by Ctrl-C, SIGTERM or its MCP client closing, it SHALL finish recording that batch, its event included, before it exits. A batch whose event can't be written SHALL leave every post as it was. When the page gets no answer to a batch, or only part of one, it SHALL say the choices may be recorded or not.

#### Scenario: Stopped while recording

- **WHEN** the program gets SIGTERM after a batch's first write and before its event
- **THEN** every choice of the batch and its event are recorded, and the program then exits

#### Scenario: The event can't be written

- **WHEN** `events.jsonl` can't be read or written while a batch is recorded
- **THEN** the page says nothing was recorded, and the posts hold none of the batch

#### Scenario: The answer doesn't arrive

- **WHEN** the program stops before the page gets its answer to a batch
- **THEN** the page doesn't say that nothing was recorded

#### Scenario: The answer is cut off

- **WHEN** the program dies half way through its answer to a batch
- **THEN** the page says the choices may be recorded or not, and never that they are recorded
