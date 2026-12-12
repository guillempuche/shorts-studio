## ADDED Requirements

### Requirement: Learning of a new release never delays a command

A run SHALL learn the latest release only from a file in the cache folder, without network access. When that answer is older than 24 hours or missing, the run SHALL record that a check started and then start a detached background check, SHALL NOT wait for it, and SHALL start none when it can't record one. The check SHALL use the `releases/latest` redirect, give up after 5 seconds, and record its answer and time, also when it fails.

#### Scenario: Offline

- **WHEN** a command runs with no network and a stale answer in the cache
- **THEN** it starts and finishes as fast as with a fresh answer, and the background check fails quietly

#### Scenario: Many runs in one day

- **WHEN** the installed binary runs 50 times within 24 hours
- **THEN** GitHub is asked at most once

### Requirement: The notice comes after a successful command, to a person

When the cached latest release is newer than the running version, the CLI SHALL print, after a command succeeds, at most two lines on stderr naming both versions and the install command for the OS. It SHALL print it at most once per 24 hours, and never with `--json`, when stderr isn't a terminal, under `mcp serve`, when `CI` is set, or when the command failed.

#### Scenario: A person in a terminal

- **WHEN** `post list` succeeds in a terminal and a newer release is cached
- **THEN** stdout is unchanged and stderr ends with the new version and the install command

#### Scenario: An agent's call

- **WHEN** `post list --json` runs with a newer release cached
- **THEN** no notice is printed

#### Scenario: Installed in a folder of the user's choosing

- **WHEN** the binary was installed with `--dir /opt/tools` and a newer release is cached
- **THEN** the install command it names sets `SHORTS_INSTALL_DIR` to `/opt/tools`, so the update replaces that copy

#### Scenario: A failed command

- **WHEN** a command fails
- **THEN** its error is the last thing printed, with no notice

### Requirement: doctor reports a newer release

`config check` and `doctor` SHALL report a newer cached release as a warning, with the install command as its fix, without failing. A running `mcp serve` SHALL look again each hour whether the answer is a day old, and start the background check when it is.

#### Scenario: An agent checks the setup

- **WHEN** `config_check` runs over MCP with a newer release cached
- **THEN** its result lists an update warning naming the new version and how to install it, and the call succeeds

#### Scenario: A server left running

- **WHEN** `mcp serve` has run for two days and a release came out on the second
- **THEN** `config_check` on the second day names that release

### Requirement: Only the installed binary checks for updates

Runs from source, from a Nix build, inside the dev sandbox, with `CI` set, or with `SHORTS_NO_UPDATE_CHECK=1` SHALL neither start the check nor print the notice.

#### Scenario: Turned off

- **WHEN** the installed binary runs with `SHORTS_NO_UPDATE_CHECK=1`
- **THEN** no request goes to GitHub and no notice is printed

#### Scenario: A worktree

- **WHEN** `bin/shorts-studio post list` runs in a worktree
- **THEN** no request goes to GitHub
