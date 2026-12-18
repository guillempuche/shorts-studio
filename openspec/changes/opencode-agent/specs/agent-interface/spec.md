## MODIFIED Requirements

### Requirement: The user's decisions SHALL need an interactive terminal

`script approve`, `post review`, `carousel review`, `attempt pick` and `attempt reject` SHALL refuse with code `needs-approval`, and record nothing, when stdin isn't an interactive terminal or when a known agent marker is set: `CLAUDECODE`, `CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED` or `OPENCODE`. An agent's shell has no terminal, and one that has a pseudo-terminal may still carry its marker.

#### Scenario: An agent runs an approval

- **WHEN** `script approve` runs with stdin that isn't a terminal
- **THEN** the script stays unapproved
- **AND** the command exits 3 with code `needs-approval`
- **AND** the fix asks the user to run it in their own terminal

#### Scenario: An agent with a pseudo-terminal

- **WHEN** `script approve` runs with a terminal and `CLAUDECODE` set
- **THEN** the script stays unapproved
- **AND** the fix asks the user to run it in a terminal outside the agent

#### Scenario: A Codex shell

- **WHEN** `script approve` runs with a terminal and `CODEX_SANDBOX` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: An OpenCode shell

- **WHEN** `script approve` runs with a terminal and `OPENCODE` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: The user approves

- **WHEN** the user runs `script approve` in their terminal and confirms
- **THEN** the script is approved
