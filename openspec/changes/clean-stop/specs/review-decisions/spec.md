# review-decisions Delta

## ADDED Requirements

### Requirement: Stopping SHALL leave a batch whole

When the program serving the review page stops while a batch is being recorded, by Ctrl-C, SIGTERM or its MCP client closing, it SHALL finish recording that batch, its event included, before it exits. A batch whose event can't be written SHALL leave every post as it was. When the page gets no answer to a batch, it SHALL say the choices may be recorded or not.

#### Scenario: Stopped while recording

- **WHEN** the program gets SIGTERM after a batch's first write and before its event
- **THEN** every choice of the batch and its event are recorded, and the program then exits

#### Scenario: The event can't be written

- **WHEN** `events.jsonl` can't be read or written while a batch is recorded
- **THEN** the page says nothing was recorded, and the posts hold none of the batch

#### Scenario: The answer doesn't arrive

- **WHEN** the program stops before the page gets its answer to a batch
- **THEN** the page doesn't say that nothing was recorded

### Requirement: The page SHALL end with the program that serves it

A review page started over MCP SHALL close when its MCP client closes the connection, and the program SHALL then exit.

#### Scenario: The chat app closes

- **WHEN** an agent has started the page with `review_serve` and the chat app closes
- **THEN** the program exits, and the page's address answers no more
