## ADDED Requirements

### Requirement: An install never takes away a working binary

When install.ps1 can't put the new binary in place, or is stopped halfway, the version installed before SHALL still start. When an earlier install left no binary under its own name but the previous one under its backup name, the next run SHALL put it back before anything else, downloading included.

#### Scenario: Stopped while it waits

- **WHEN** the installer is killed while it waits for a held file
- **THEN** the installed version still starts

#### Scenario: Stopped between the two steps of the swap

- **WHEN** the install folder holds the previous binary under its backup name and no `shorts-studio.exe`, and the installer runs without a network
- **THEN** the previous version is back as `shorts-studio.exe` and starts, and the installer exits 3

### Requirement: A Windows install waits for a held file

install.ps1 SHALL wait a limited time for a file that another program holds open. When it gives up, it SHALL exit 6, say that the installed version still works, and name the programs to close when Windows can tell which they are. It SHALL not tell the user to close a running shorts-studio, which doesn't stand in the way.

#### Scenario: The new file is held for a moment

- **WHEN** Windows or an antivirus has the new `shorts-studio.exe` open for a few seconds after it was checked
- **THEN** the installer waits, then finishes and exits 0

#### Scenario: Another program keeps the installed file open

- **WHEN** another program keeps the installed `shorts-studio.exe` open for longer than the wait, without letting it be replaced
- **THEN** the installer exits 6 naming that program, the installed version still starts, and no temporary file is left

### Requirement: Uninstalling on Windows waits for a held file

uninstall.ps1 SHALL wait a limited time for a binary that another program holds open for a moment, and SHALL also remove what earlier installs left beside it. When a file can't be removed, it SHALL say so and what to close. Neither uninstall.ps1 nor install.ps1 SHALL start shorts-studio's update check.

#### Scenario: Held for a moment

- **WHEN** another program has `shorts-studio.exe` open for a few seconds while uninstall.ps1 runs
- **THEN** the binary is removed

#### Scenario: Outside CI, with no update check today

- **WHEN** uninstall.ps1 or install.ps1 runs the installed binary to ask it something
- **THEN** no update check is started

## MODIFIED Requirements

### Requirement: Upgrading while shorts-studio runs

Installing over a binary that is running, such as an agent's MCP server, SHALL succeed on every OS without stopping it, also when copies from earlier upgrades are still running. The installers SHALL end by saying to restart any agent running `shorts-studio mcp serve`, then to run `shorts-studio doctor`.

#### Scenario: Windows upgrade with the MCP server running

- **WHEN** install.ps1 runs while `shorts-studio.exe mcp serve` is running
- **THEN** the new version is installed, and the running server keeps running until restarted

#### Scenario: A second Windows upgrade before the agents restart

- **WHEN** install.ps1 runs again while one server from before the first upgrade and one from after it are running
- **THEN** the new version is installed, and both servers keep running

### Requirement: Failures say what happened and what to do

Every way an installer stops SHALL print, on stderr, one sentence on what happened and one on what to do next, and exit with the code for that kind of failure: 1 unsupported computer, 2 bad option, 3 network or download, 4 checksum mismatch, 5 installed but won't start, 6 install folder not writable or the installed file can't be replaced. Checks that need no download SHALL run before downloading.

#### Scenario: Unwritable folder

- **WHEN** the install folder can't be written
- **THEN** the installer exits 6 before downloading, naming the folder and how to choose another

#### Scenario: Download fails

- **WHEN** GitHub can't be reached
- **THEN** the installer exits 3, saying which file couldn't be downloaded and to check the connection or proxy
