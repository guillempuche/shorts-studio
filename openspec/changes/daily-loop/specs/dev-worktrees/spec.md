## ADDED Requirements

### Requirement: A worktree's notes SHALL stay in its sandbox

When `bin/shorts-studio` runs in the sandbox, `SHORTS_NOTES_DIR` SHALL point at the sandbox's `notes/` folder, replacing any value from the environment, so branch code never writes into the user's notes.

#### Scenario: A notes folder in the user's shell

- **WHEN** the user's shell sets `SHORTS_NOTES_DIR` and a worktree runs `note export`
- **THEN** the note is written under the sandbox's `notes/`
