# Installers and releases that work on any computer

Builds on: nothing

## Why

The release cross-compiles every binary on one Linux runner and runs only the Linux x64 one before publishing. The macOS Intel binary ships with a broken signature that no Mac has ever run, and Intel Macs aren't a platform the project wants to keep supporting. Alpine users get a loader error. Both installers call GitHub's rate-limited API. And nothing tells a macOS user that the install folder isn't on PATH.

## What Changes

- Each release binary is built on its own OS and CPU, or for musl, and smoke-tested on a machine of its kind before the release is published. Only the files that passed are published: macOS on Apple Silicon, Linux x64 and arm64 for glibc and for musl (new), and Windows x64. CI runs the same build on every pull request. Bun is pinned.
- **BREAKING:** no more Intel macOS build. install.sh on an Intel Mac stops with a clear sentence. Past releases keep their Intel asset.
- The macOS binary is signed ad hoc on a Mac, so its signature is valid.
- install.sh picks the glibc or the musl build from the system's loader, and stops before downloading when there's neither. It names Nix instead.
- Both installers take the latest tag from GitHub's `releases/latest` redirect, with no API call.
- Both installers ask before adding the install folder to PATH, and edit nothing when no one can answer. **BREAKING** for scripted Windows installs: `install.ps1` no longer edits PATH without a terminal unless `SHORTS_MODIFY_PATH=yes`.
- Upgrading while an agent runs `shorts-studio mcp serve` works on every OS. The installers end by saying to restart the agent, then to run `doctor`.
- `install.ps1` turns on TLS 1.2 for Windows PowerShell 5.1, hides the slow progress bar, matches PATH entries exactly, keeps `%VARIABLE%` entries as they are, refuses 32-bit Windows, and notes that ARM64 runs the x64 build under emulation.
- Every installer failure says what happened and what to do, with its own exit code, and checks that need no download run first. Run without a terminal, as an agent does, the installers never wait for input and end with the binary's absolute path. Flags (`--version`, `--dir`, `--modify-path`, `--no-modify-path`, `--help`) sit alongside the environment variables.
- Uninstalling removes the binary, the PATH lines the installer added and the cache, then asks, defaulting to no, whether to delete posts and settings too, into the Trash where there is one. Without a person at a terminal it keeps them, and it never deletes a folder it didn't create.
- The release notes and README tell people who download a macOS binary in a browser to use install.sh. The README states the OS and CPU floors.

## Out of scope

- Developer ID signing and notarization: ad hoc for now.
- ffmpeg guidance and doctor's fixes per OS: the doctor lane.
- Renders on Windows in CI: the Windows lane.
- Moving the data and posts folders to each OS's conventions: a separate change, with a migration.
- A Windows ARM64 build, an icon or version info on the .exe, and a `shorts-studio upgrade` command.

## Capabilities

### New Capabilities

- `distribution`: how shorts-studio's binaries are built, checked and published, and how the installers choose, verify and install them.

### Modified Capabilities

None.

## Impact

- `.github/workflows/`: new `binaries.yml`, `ci.yml` (its `binary` job, new installer jobs), `release.yml`, new `.github/release-notes-preamble.md`.
- `scripts/build-binary.ts` (musl targets), `scripts/verify-flows.ts`, new `scripts/install.test.ts`.
- `install.sh`, `install.ps1`, `uninstall.ps1`, `uninstall.sh` (wording).
- `README.md`, `CONTRIBUTING.md`, `.agents/skills/release/SKILL.md`, `CHANGELOG.md`.
- Releases gain two assets (`-musl`) and take about 10–15 minutes.
