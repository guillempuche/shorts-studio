## MODIFIED Requirements

### Requirement: The sandbox SHALL make every paid provider unreachable

In the sandbox, every paid provider's key SHALL have a fake, non-empty value, and its address SHALL be a local port that refuses connections, except for a fake the next requirement allows. A Keychain lookup SHALL find nothing, even for a key the sandbox didn't list, so no command can use a real key or send a paid request to a real service. A provider added later SHALL be covered without editing the sandbox, whichever package or app declares it.

#### Scenario: A paid command in a worktree

- **WHEN** `image generate` runs in a worktree without `--dry-run`, and no fake was started
- **THEN** it fails before anything is sent, spends nothing, and the Keychain is never read

#### Scenario: A new provider

- **GIVEN** a new provider declared with its paid-service id and its key name
- **WHEN** a command runs in the sandbox
- **THEN** that provider's key is fake and its address is the dead port

#### Scenario: A provider in another package

- **GIVEN** a paid service and its key declared in a package other than `packages/providers`, in a folder inside its `src`
- **WHEN** a command runs in the sandbox
- **THEN** that provider's key is fake and its address is the dead port

#### Scenario: A key the sandbox didn't list

- **GIVEN** a key that is in the user's Keychain and that the sandbox set no fake value for
- **WHEN** a command looks it up in the sandbox
- **THEN** the lookup finds nothing

## ADDED Requirements

### Requirement: The sandbox SHALL refuse when it can't be sure

When the sandbox can't be sure it found every paid service and key, because it can't read a source file, can't parse a declaration, or finds no service or no key, the command SHALL stop with exit 2 before it runs. Standard error SHALL say what to fix.

#### Scenario: A source file that can't be read

- **GIVEN** a source file without read permission in any package
- **WHEN** a command runs in the sandbox
- **THEN** it stops with exit 2 before the command runs, naming the file

#### Scenario: A declaration the sandbox can't parse

- **GIVEN** a paid service declared over several lines
- **WHEN** a command runs in the sandbox
- **THEN** it stops with exit 2 before the command runs, printing the line and how to write it

#### Scenario: Nothing found

- **GIVEN** a checkout whose source declares no paid service or no key
- **WHEN** a command runs in the sandbox
- **THEN** it stops with exit 2 before the command runs, saying that it found none

#### Scenario: A shell that sets the sandbox up for itself

- **GIVEN** the verify skill's shell, where the sandbox refused
- **WHEN** the cause is fixed and the shell sets the sandbox up again
- **THEN** the sandbox starts, and in between a Keychain lookup from that shell finds nothing
