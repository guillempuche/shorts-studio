## ADDED Requirements

### Requirement: Attempts SHALL be readable on both surfaces

`post history` SHALL list, per beat, every attempt with its model, seed, prompt, cost, experiment, the user's latest verdict, whether it's current and whether its file is there, and SHALL name the command the user runs to pick one. `post show` SHALL say how many attempts the post has. Both, and `attempt report`, SHALL be MCP tools too.

#### Scenario: Comparing a beat's attempts

- **WHEN** `post_history` is called for a post whose beat 3 has three attempts
- **THEN** it lists all three, marking the current one

### Requirement: The attempt report SHALL read every post it can

`attempt report` SHALL count across every post, archived ones too, or the posts and experiment given, and SHALL list apart a post whose `post.json` or history can't be read.

#### Scenario: One post's history damaged

- **WHEN** one post's `history.jsonl` has a hand-edited line
- **THEN** the report counts the other posts and lists that one apart, with its fix

### Requirement: Archiving SHALL say it removes files

`post archive` SHALL say in its description and its result which attempts' image files it removed, and its MCP tool SHALL be marked destructive.

#### Scenario: An agent's tools

- **WHEN** an MCP client lists the tools
- **THEN** `post_archive` is marked destructive
