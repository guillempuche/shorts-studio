# Design

## Context

See proposal.md for the motivation. Facts that shape the approach, measured on 2026-12-09 against v2026.12.8-1:

- **The x64 macOS signature.** The released `shorts-studio-macos-x64` carries Bun's own Developer ID signature, invalidated by the program Bun appends (`codesign -v`: "code or signature have been modified"). The arm64 one is ad hoc and valid. Re-signing the x64 file ad hoc makes it valid, and it still passes every smoke check (under Rosetta).
- **Bun 1.4.5,** the version the release used, ships one x64 binary that needs SSE4.2 and picks AVX2 at run time, so there's no AVX2 floor. The glibc builds reference nothing above `GLIBC_2.17` and run on CentOS 7.
- **musl works.** Bun 1.4.5's `bun-linux-{x64,arm64}-musl` builds, with Takumi's musl module, pass all 23 smoke checks in `node:26-alpine` with Alpine's own ffmpeg, libass captions included. Takumi's musl builds are already in the lockfile.
- **Runners.** GitHub offers native runners for every target, free for this public repository: `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-latest` (arm64) and `windows-latest`. CI already builds natively on three of them.
- **The latest tag.** `releases/latest` answers with a 302 that names the tag, without the API.

## Goals / Non-Goals

**Goals:**
- One build-and-test recipe used by CI and the release, so a pull request proves what a release will publish.
- Installer behaviour that is testable without the network: a local source folder and a loader root.

**Non-Goals:**
- A self-updating binary.
- Package managers (Homebrew, winget, apk).

## Decisions

- **A reusable workflow, `binaries.yml`, called by `ci.yml` and `release.yml`.**
  - One native leg per asset. The two musl legs build on the Linux runner of their CPU and run the smoke test inside a pinned `node:26-alpine` image with `apk add ffmpeg`.
  - Each leg writes `<asset>.sha256` after its smoke test and uploads the pair as its last step.
  - The release's `publish` job counts the six binaries, runs `sha256sum -c` on each, writes `checksums.txt` and creates the release. It is the only job allowed to write.
  - _Alternative:_ keep cross-compiling on one runner and add test-only jobs on each OS. Rejected: two recipes, a Windows .exe that can't take Windows-only build flags, and the Mac signature would still need a Mac.
- **Ad-hoc re-signing on the Mac leg** (`codesign --remove-signature`, then `--force --sign -`, then `codesign -v`).
  - _Alternative:_ Developer ID signing and notarization. Deferred by the user: it needs an Apple account and secrets. Browser downloaders are pointed at install.sh instead.
- **The libc is chosen from the loader that exists.**
  - install.sh looks for glibc's loader for the CPU, then musl's, under `SHORTS_LIBC_ROOT` (default `/`, a test hook), before it downloads anything.
  - The glibc binary's ELF interpreter is exactly that path, so the check can't refuse a system that could run it.
  - _Alternative:_ parse `ldd --version`. Rejected: `ldd` is missing on some minimal systems, and its wording varies.
- **The tag comes from the redirect.**
  - curl reads the effective URL. PowerShell uses `HttpWebRequest` with `AllowAutoRedirect = $false`, which behaves the same in 5.1 and 7.
  - With only wget, both files come from `releases/latest/download/`. A release published between the two downloads is then caught by the checksum, with a "run it again" hint.
- **`SHORTS_DOWNLOAD_URL`** takes a URL or a local folder, as a mirror. CI points it at the pull request's own binaries, so the installer jobs test new scripts with new binaries, offline. One job per OS family also installs the real published release, to prove the redirect.
- **Safe replacement.**
  - install.sh copies the binary into the install folder under a temporary name and renames it over the old one in that folder. A running process keeps the old file, and no `mv` across file systems truncates it.
  - install.ps1 renames a running `shorts-studio.exe` to `.old`, which Windows allows, moves the new one in, and deletes `.old` when it can.
- **PATH.**
  - install.sh asks on `/dev/tty`, because under `curl | sh` stdin is the script. It writes one `export` line, or a fish `conf.d` file, and checks the file first so the line isn't added twice.
  - install.ps1 reads and writes the user `Path` as a raw registry value (`REG_EXPAND_SZ`), so `%VARIABLE%` entries survive, and then broadcasts the settings change.
  - _Alternative:_ `[Environment]::SetEnvironmentVariable`. Rejected: it writes the expanded value back, flattening the user's variables.
- **Output for people and for agents.** A terminal on stderr turns on colour (unless `NO_COLOR`), curl's progress bar and the PATH question. Without one, the output is plain lines, errors go to stderr as `error:` lines, nothing waits for input, and the last line names the absolute path. Exit codes are fixed per kind of failure, so an agent can tell a network problem (retry) from an unsupported computer (stop).
  - _Alternative:_ a `--json` output. Rejected for now: the install prints a handful of lines, and the exit code plus the last line carry what an agent needs.
- **Flags and environment variables.** Flags for people typing `sh -s -- --dir …` or running the file; environment variables for `irm | iex`, where flags can't be passed. A flag wins.
- **The scripts' bodies are wrapped** in `main "$@"` and `& { }`. A cut-off download then runs nothing, and `iex` leaves the caller's session unchanged.

## Risks / Trade-offs

- [Intel Mac users lose new releases] → install.sh tells them so before downloading; v2026.12.8-1 stays available with `--version`.
- [Releases take about 8–12 minutes instead of under one] → accepted: the time buys a test on every platform.
- [musl users get Alpine's ffmpeg 6.1] → the spike rendered captions with it. Doctor's per-OS fixes are the doctor lane's.
- [The pinned Alpine image digest disappears upstream] → the musl legs fail before publishing; bump the digest.
- [A profile edit lands in an unexpected file for an unusual shell] → it's one appended line, the installer names the file, and nothing happens without a yes.
- [Windows' PATH broadcast misses an already open terminal] → the installer says to open a new one, as it does today.

## Migration Plan

Nothing to migrate.
- Existing installs keep working, and the next install over them uses the new scripts.
- Scripted Windows installs that relied on PATH being added without a terminal must set `SHORTS_MODIFY_PATH=yes`; the CHANGELOG says so.
- Rollback: revert the commit. Releases already published keep their assets.
