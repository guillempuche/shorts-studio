## MODIFIED Requirements

### Requirement: The setup check SHALL fail with the fixes

`config check` and its alias `doctor` SHALL check ffmpeg, ffprobe, yt-dlp and the API keys. ffmpeg SHALL have libass when ASS draws the captions (`render.text` `ass`, the default); when Takumi draws them, an ffmpeg without libass SHALL be a warning. When something blocks the work, it SHALL fail with code `missing-tool`, name each blocking problem with its fix, and name `config show --json`, which lists every check with its status and fix.

#### Scenario: No ffmpeg

- **WHEN** ffmpeg isn't installed
- **THEN** `doctor` exits 1
- **AND** its message names ffmpeg and how to install it

#### Scenario: Takumi without libass

- **WHEN** ffmpeg has no libass and `render.text` is `takumi`
- **THEN** `doctor` warns about ffmpeg and ends with `Ready.`

#### Scenario: A broken settings file

- **WHEN** config.json or brand.json isn't valid
- **THEN** every command still starts, using the defaults and any valid `SHORTS_*` variables
- **AND** `doctor` fails, naming the file and the problem

#### Scenario: The checks as data

- **WHEN** `doctor --json` fails
- **THEN** its fix names `config show --json`
- **AND** it doesn't refer to rows printed above

### Requirement: Fixes SHALL say when the MCP server needs a restart

Every setup check row about a setting, a key or a tool path set in the settings, and every refusal because of the settings, SHALL say that a running MCP server keeps the settings and environment it started with, so it needs a restart after the fix. A key in the macOS Keychain or in Windows Credential Manager SHALL be read on every call, so adding one there SHALL need no restart.

#### Scenario: A setting fixed while the server runs

- **WHEN** a client calls `config_check` and a settings row fails
- **THEN** that row's fix says to restart the MCP server after fixing the setting

#### Scenario: A tool path fixed while the server runs

- **WHEN** a client calls `config_check` and `tools.ffmpeg` names no program
- **THEN** the ffmpeg row's fix says to restart the MCP server after fixing it

### Requirement: The setup check SHALL warn when HDR clips can't be converted

`doctor` SHALL warn, without failing, when the ffmpeg in use has no `zscale` filter, saying that HDR clips can't be imported and how to get an ffmpeg that has it on this operating system.

#### Scenario: Homebrew's default ffmpeg

- **WHEN** ffmpeg has no `zscale` filter
- **THEN** `doctor` still exits 0
- **AND** it warns that HDR clips can't be imported, naming `ffmpeg-full` on macOS

### Requirement: Keys SHALL never be written or logged

API keys SHALL come only from the environment or the OS's own key store (the macOS Keychain, Windows Credential Manager), and SHALL never appear in settings files, logs, errors or command output. A key SHALL be sent only to its provider's own addresses.

#### Scenario: A failed provider call

- **WHEN** a provider rejects a request
- **THEN** the error names the provider and the fix, and holds no key

#### Scenario: A saved request that points elsewhere

- **WHEN** a request saved in `post.json` names an address that isn't the provider's
- **THEN** nothing is sent there
- **AND** the error says to undo the edit or send a new request

#### Scenario: A key in Windows Credential Manager

- **WHEN** `FAL_KEY` is unset on Windows and Credential Manager holds a generic credential named like its Keychain entry
- **THEN** that credential is used as the key

## ADDED Requirements

### Requirement: Tool rows SHALL fit the machine they run on

A tool's fix SHALL name the install for the operating system it runs on, and SHALL name `nix develop` only when shorts-studio runs from a clone of its repository. A tool row SHALL name the program it ran and where that came from; when the tool isn't found, it SHALL list the PATH it searched.

#### Scenario: Homebrew's ffmpeg on macOS

- **WHEN** the installed binary finds an ffmpeg without libass on macOS and `render.text` is `ass`
- **THEN** `doctor` exits 1
- **AND** the fix names `brew install ffmpeg-full` and the `tools.ffmpeg` setting that names it, or `render.text` `takumi`
- **AND** it doesn't name `nix develop`

#### Scenario: An MCP server with a short PATH

- **WHEN** an MCP server started with `PATH=/usr/bin:/bin` finds no ffmpeg
- **THEN** the ffmpeg row lists `/usr/bin` and `/bin` and names `tools.ffmpeg`

### Requirement: The programs to run SHALL be nameable

`tools.ffmpeg` and `tools.ffprobe` in `config.json`, or `SHORTS_TOOLS_FFMPEG` and `SHORTS_TOOLS_FFPROBE`, SHALL name the absolute path of the program to run in place of the one found on PATH. When only `tools.ffmpeg` is set, the ffprobe and ffplay in the same folder SHALL be used when they exist. A path that isn't absolute, or names no program, SHALL make that tool's setup check row fail, naming the setting; it SHALL NOT stop paid calls.

#### Scenario: A keg-only ffmpeg

- **WHEN** `tools.ffmpeg` names `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` and PATH has no ffmpeg
- **THEN** drafts render with that ffmpeg and durations are read with the ffprobe beside it
- **AND** `doctor` names both paths and says they came from `tools.ffmpeg`

#### Scenario: A relative path

- **WHEN** `SHORTS_TOOLS_FFMPEG` is `ffmpeg-full/bin/ffmpeg`
- **THEN** `doctor` fails on the ffmpeg row, naming `tools.ffmpeg` and saying it must be an absolute path

### Requirement: The setup check SHALL warn about synced folders

`doctor` SHALL warn, without failing, when the posts or the data folder is inside iCloud Drive, Dropbox, OneDrive or Google Drive, naming the service and pointing at the outbox. The outbox itself SHALL NOT be warned about.

#### Scenario: Posts in Dropbox

- **WHEN** `SHORTS_POSTS_DIR` is inside `~/Library/CloudStorage/Dropbox`
- **THEN** `doctor` warns that the posts folder is synced by Dropbox and names `outbox.dir`
- **AND** it still ends with `Ready.` when nothing else blocks

### Requirement: Key fixes SHALL fit the user's shell

A missing key's fix SHALL give the commands for the user's shell: `export` for POSIX shells, `set -gx` for fish, and on Windows without a POSIX shell, PowerShell's `$env:` for the session and `[Environment]::SetEnvironmentVariable` to keep it, plus `cmdkey` for Credential Manager. On macOS it SHALL also give the Keychain command.

#### Scenario: PowerShell on Windows

- **WHEN** `FAL_KEY` is missing on Windows and `SHELL` is unset
- **THEN** the fix names `$env:FAL_KEY`, `SetEnvironmentVariable` and `cmdkey`, and not `export`
