## ADDED Requirements

### Requirement: Post views SHALL name a post's unknown keys

`post show` SHALL list a post's unknown keys in `unknownKeys`, each with its path and closest field, print one warning line for each, and, unless the post is archived, make the user's fix its `next`. `post list` SHALL name them for each post that has them. Both SHALL do so on the CLI and over MCP.

#### Scenario: post show with a typo

- **WHEN** `post show --json` runs on a post whose `brief` has the key `titles`
- **THEN** `unknownKeys` names `brief.titles` with closest `brief.title`
- **AND** `next` is a step by `user`

#### Scenario: post list with a typo

- **WHEN** one post has an unknown key and `post list` runs
- **THEN** every post is listed with its stage
- **AND** that post's entry names the key

### Requirement: The setup check SHALL warn about unknown keys in posts

`config check` and `config show` SHALL have a `post keys` check that warns, naming each post that isn't archived and has unknown keys, with its keys. It SHALL NOT be blocking. With none, it SHALL be ok.

#### Scenario: One post with a typo

- **WHEN** one post has an unknown key
- **THEN** `doctor` passes
- **AND** its `posts` row warns, naming that post
