# distribution Specification

## Purpose

How shorts-studio's binaries are built, checked and published for each platform, and how the install scripts choose, verify and install the right one, so that anyone can install a binary that starts.

## Requirements

### Requirement: Each published binary ran on its own kind of machine

A release SHALL publish only binaries that were built for their platform and passed the binary smoke test on a machine of that OS and CPU (musl builds on a musl system). Published files SHALL be byte-identical to the tested ones. If any platform's build or test fails, the release SHALL publish nothing. Pull requests SHALL run the same builds and tests.

#### Scenario: One platform fails its smoke test

- **WHEN** the Linux arm64 musl binary fails the smoke test in a release run
- **THEN** no GitHub Release is created, and `releases/latest` still points at the previous release

#### Scenario: A file changes after its test

- **WHEN** a binary's bytes at publishing differ from the checksum recorded after its smoke test
- **THEN** the release stops before publishing

#### Scenario: A pull request touches the build

- **WHEN** CI runs on a pull request
- **THEN** every platform's binary is built and smoke-tested as a release would do it

### Requirement: Release platforms

Each release SHALL publish binaries for macOS on Apple Silicon (arm64), for Linux x64 and arm64 for glibc and for musl, and for Windows x64, together with `checksums.txt` holding each binary's SHA-256.

#### Scenario: Assets of a release

- **WHEN** a release is published
- **THEN** it holds `shorts-studio-macos-arm64`, `-linux-x64`, `-linux-arm64`, `-linux-x64-musl`, `-linux-arm64-musl`, `-windows-x64.exe` and `checksums.txt`

### Requirement: macOS binaries are validly signed

Every published macOS binary SHALL carry a code signature that `codesign -v` accepts.

#### Scenario: Checking a released macOS binary

- **WHEN** `codesign -v` runs on a published macOS binary
- **THEN** it reports the signature valid

### Requirement: The installer picks the build for the system's C library

On Linux, install.sh SHALL install the glibc build when glibc's loader for the CPU is present, else the musl build when musl's is. When neither is present, it SHALL stop before downloading anything, exit non-zero, and name Nix as the way to run shorts-studio there.

#### Scenario: Alpine

- **WHEN** install.sh runs on Alpine Linux
- **THEN** it installs the `-musl` build for the CPU

#### Scenario: Both loaders present

- **WHEN** a glibc system also has musl's loader installed
- **THEN** it installs the glibc build

#### Scenario: No loader

- **WHEN** install.sh runs where neither loader exists
- **THEN** it exits 1 before any download, saying the system has neither and how to use Nix

### Requirement: Installing without the GitHub API

The installers SHALL find the latest release from GitHub's `releases/latest` redirect, not from the GitHub API, and SHALL download that one tag's binary and `checksums.txt`. `SHORTS_VERSION` SHALL select a tag instead.

#### Scenario: Many installs from one network

- **WHEN** installs from one address exceed the GitHub API's unauthenticated limit
- **THEN** the installers still find and download the latest release

### Requirement: Checked before it's installed

The installers SHALL install a binary only when its SHA-256 matches `checksums.txt`. After installing, they SHALL run it with `--version` and SHALL exit non-zero, showing its output, when it doesn't start.

#### Scenario: Corrupt download

- **WHEN** the downloaded binary's checksum doesn't match
- **THEN** nothing is installed and the installer exits 1

#### Scenario: A binary that won't start

- **WHEN** the installed binary fails `--version`
- **THEN** the installer prints its output and where the supported systems are listed, and exits 1

### Requirement: The installer asks before editing PATH

When the install folder isn't on PATH, the installers SHALL ask whether to add it, with yes as the default answer. `SHORTS_MODIFY_PATH=yes` or `no` SHALL answer without asking. With no one to ask, they SHALL change nothing and say what to add. install.sh SHALL write to the profile of the user's shell and SHALL not add the same line twice.

#### Scenario: zsh on macOS, answered yes

- **WHEN** a zsh user on macOS answers yes
- **THEN** `~/.zprofile` gains one line putting the folder on PATH, and the installer says to open a new terminal

#### Scenario: No terminal

- **WHEN** an installer runs with no terminal and without `SHORTS_MODIFY_PATH`
- **THEN** PATH and profiles are unchanged, and it prints the line to add

#### Scenario: Installing twice

- **WHEN** the line is already in the profile
- **THEN** it isn't added again

### Requirement: Windows PATH entries are kept as they are

When install.ps1 or uninstall.ps1 edits the user's PATH, every other entry SHALL keep its exact text, `%VARIABLE%` references included. An entry SHALL count as the install folder only when it names that same folder, compared case-insensitively and ignoring a trailing backslash.

#### Scenario: An entry with a variable

- **WHEN** the user's PATH holds `%USERPROFILE%\tools` and install.ps1 adds its folder
- **THEN** that entry still reads `%USERPROFILE%\tools`, and the install folder appears once

#### Scenario: A folder whose name contains the install folder's

- **WHEN** PATH holds only a longer folder whose name starts with the install folder's
- **THEN** install.ps1 still adds the install folder

### Requirement: Upgrading while shorts-studio runs

Installing over a binary that is running, such as an agent's MCP server, SHALL succeed on every OS without stopping it, also when copies from earlier upgrades are still running. The installers SHALL end by saying to restart any agent running `shorts-studio mcp serve`, then to run `shorts-studio doctor`.

#### Scenario: Windows upgrade with the MCP server running

- **WHEN** install.ps1 runs while `shorts-studio.exe mcp serve` is running
- **THEN** the new version is installed, and the running server keeps running until restarted

#### Scenario: A second Windows upgrade before the agents restart

- **WHEN** install.ps1 runs again while one server from before the first upgrade and one from after it are running
- **THEN** the new version is installed, and both servers keep running

### Requirement: Windows PowerShell and systems the build can't run on

install.ps1 SHALL work in Windows PowerShell 5.1 and PowerShell 7. It SHALL stop on 32-bit Windows, and on ARM64 Windows SHALL say that it installs the x64 build, which runs under Windows' emulation.

#### Scenario: Windows PowerShell 5.1

- **WHEN** install.ps1 runs in Windows PowerShell 5.1
- **THEN** it downloads from GitHub over TLS 1.2 and installs

#### Scenario: 32-bit Windows

- **WHEN** install.ps1 runs on 32-bit Windows
- **THEN** it exits with an error before downloading

### Requirement: Intel Macs are refused

install.sh SHALL stop before downloading on a Mac with an Intel processor, exit 1, and say that shorts-studio needs Apple Silicon. A shell running under Rosetta on Apple Silicon SHALL get the Apple Silicon build.

#### Scenario: Intel Mac

- **WHEN** install.sh runs on an Intel Mac
- **THEN** it exits 1 before any download, saying a Mac with Apple Silicon is needed

#### Scenario: Rosetta shell on Apple Silicon

- **WHEN** install.sh runs in a shell translated by Rosetta on an Apple Silicon Mac
- **THEN** it installs `shorts-studio-macos-arm64`

### Requirement: Failures say what happened and what to do

Every way an installer stops SHALL print, on stderr, one sentence on what happened and one on what to do next, and exit with the code for that kind of failure: 1 unsupported computer, 2 bad option, 3 network or download, 4 checksum mismatch, 5 installed but won't start, 6 install folder not writable or the installed file can't be replaced. Checks that need no download SHALL run before downloading.

#### Scenario: Unwritable folder

- **WHEN** the install folder can't be written
- **THEN** the installer exits 6 before downloading, naming the folder and how to choose another

#### Scenario: Download fails

- **WHEN** GitHub can't be reached
- **THEN** the installer exits 3, saying which file couldn't be downloaded and to check the connection or proxy

### Requirement: Installers run unattended

With no terminal attached, the installers SHALL never wait for input, SHALL print no colour or progress bar, and on success SHALL end with a line naming the installed version and the binary's absolute path. They SHALL also print no colour when `NO_COLOR` is set. The version, install folder and PATH choice SHALL each be settable by a flag or an environment variable, the flag winning.

#### Scenario: An agent runs the installer

- **WHEN** an agent runs `curl -fsSL …/install.sh | sh` with no terminal
- **THEN** it finishes without waiting, leaves PATH and profiles alone, and its last line is `shorts-studio <version> installed at <absolute path>`

#### Scenario: Unknown flag

- **WHEN** install.sh gets a flag it doesn't know
- **THEN** it exits 2 and lists the flags it takes

### Requirement: A release appears only when complete

A release SHALL become visible, and `releases/latest` SHALL move to it, only after every asset is uploaded and their names match the expected list. A failed or interrupted run SHALL leave the previous release as the latest.

#### Scenario: Upload interrupted

- **WHEN** a release run stops after uploading some assets
- **THEN** no new release is public and `releases/latest` still points at the previous one

### Requirement: Build provenance

Each release SHALL carry a GitHub build-provenance attestation for every binary and for `checksums.txt`, verifiable with `gh attestation verify`.

#### Scenario: Verifying a download

- **WHEN** someone runs `gh attestation verify` on a downloaded binary against the repository
- **THEN** it confirms the file was built by the release workflow from the tagged commit

### Requirement: Checks before downloading

Before downloading, the installers SHALL refuse with the floor named: macOS before 13, Windows before build 17763, and on Linux x64 a CPU without SSE4.2. On a musl system missing the C++ runtime libraries, install.sh SHALL say the exact command that adds them.

#### Scenario: Alpine without the C++ runtime

- **WHEN** install.sh runs on Alpine without `libstdc++` and `libgcc`
- **THEN** it exits 1 before downloading and prints `apk add libstdc++ libgcc`

#### Scenario: macOS 12

- **WHEN** install.sh runs on macOS 12
- **THEN** it exits 1 before downloading, saying macOS 13 or newer is needed

### Requirement: Reinstalling, upgrading and downgrading

The installers SHALL read the installed version first. When it equals the target, they SHALL download nothing and exit 0 unless forced. Otherwise they SHALL say whether they upgrade or downgrade, from which version to which. After installing, they SHALL warn when another `shorts-studio` comes first on PATH.

#### Scenario: Same version

- **WHEN** the target version is already installed
- **THEN** the installer says so, downloads nothing, and exits 0

#### Scenario: Shadowed by another install

- **WHEN** another `shorts-studio` comes earlier on PATH than the install folder
- **THEN** the installer warns that the shell will still run that one, naming its path

### Requirement: Uninstall removes what install added

install.sh SHALL mark every profile line it adds. The uninstallers SHALL remove the binary, those marked lines and shorts-studio's cache, and SHALL exit 0 when nothing is installed.

#### Scenario: Uninstall after a PATH edit

- **WHEN** uninstall.sh runs after install.sh added a line to `~/.zprofile`
- **THEN** that line, the binary and the cache are gone, and every other line of `~/.zprofile` is unchanged

### Requirement: Uninstall asks before deleting data

The uninstallers SHALL ask, defaulting to no, before deleting the data and posts folders, listing each folder with what it holds. They SHALL move them to the Trash or Recycle Bin when there is one. Without a person at a terminal they SHALL keep the data, and SHALL refuse a request to delete it. They SHALL never delete a folder that isn't named `shorts-studio`, the outbox or notes folders, or anything outside the home folder.

#### Scenario: Default answer

- **WHEN** the user presses Enter at the data question
- **THEN** posts, settings and the ledger stay, and the uninstaller says where they are

#### Scenario: Yes on macOS

- **WHEN** the user answers yes on macOS
- **THEN** the data and posts folders are in the Trash

#### Scenario: An agent asks to delete data

- **WHEN** an uninstaller runs with `--purge` and no terminal
- **THEN** it exits 2 without deleting anything, saying deleting data is the user's decision in their own terminal

#### Scenario: Posts in a folder the user chose

- **WHEN** `SHORTS_POSTS_DIR` points at `~/Videos` and the user answers yes
- **THEN** `~/Videos` is not deleted, and the uninstaller lists it for the user to handle

### Requirement: Hand-off to agents and CI

On success, the installers SHALL print the command that registers the MCP server with the binary's absolute path. When `GITHUB_PATH` is set, they SHALL add the install folder to it unless told not to modify PATH.

#### Scenario: GitHub Actions

- **WHEN** install.sh runs in a GitHub Actions step
- **THEN** later steps of that job find `shorts-studio` on PATH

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

### Requirement: A release publishes every change's entry

The version's section in CHANGELOG.md, which the GitHub Release publishes as its notes, SHALL hold the entries under `[Unreleased]` and those of every committed file in `changelog/`, each heading once. Headings SHALL come in one fixed order; under each, the `[Unreleased]` entries come first, then the files' by file name. The release's commit SHALL delete those files.

#### Scenario: Entries of both kinds

- **GIVEN** a line under `[Unreleased]` → `### Fixed` and two files with entries under `### Added` and `### Fixed`
- **WHEN** a release is cut
- **THEN** the version's section has one `### Added` and one `### Fixed` holding all the entries, `[Unreleased]` is empty, and the files are gone from the release's commit

#### Scenario: Nothing to publish

- **WHEN** `[Unreleased]` is empty and `changelog/` has no entry
- **THEN** the release refuses before changing anything

#### Scenario: The push is refused

- **WHEN** the release's push fails
- **THEN** CHANGELOG.md and the entry files are back as they were, and no tag is left

#### Scenario: An entry nobody committed

- **WHEN** a release is cut with an untracked file in `changelog/`
- **THEN** the file is neither published nor deleted

### Requirement: A release stops when a released section gained text

A release SHALL compare the released sections of CHANGELOG.md with those in the last release's tag. When they hold a line the tag doesn't, an entry's detail included, it SHALL stop before changing anything, since no release notes would ever hold that line. It SHALL name the line, and say to move a new entry to a file, `changelog/<change>.md`, and to undo an edit to an old one. A dry run SHALL stop too.

#### Scenario: A branch from before the last release

- **GIVEN** a branch added a line under `[Unreleased]`, and merged after a release into the section that release published
- **WHEN** the next release is cut, or its dry run
- **THEN** it stops, naming the line and its section, and no file, commit or tag has changed

### Requirement: A dry run shows the notes and changes nothing

A release's dry run SHALL print the notes that a release cut then would publish, and SHALL leave every file, commit and tag as it was.

#### Scenario: Dry run with entry files

- **GIVEN** entries under `[Unreleased]` and in `changelog/`
- **WHEN** the maintainer runs the release as a dry run
- **THEN** it prints the version and all the entries in their published order, and `git status` shows no change
