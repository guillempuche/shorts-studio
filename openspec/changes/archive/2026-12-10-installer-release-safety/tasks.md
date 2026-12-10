# Tasks

## 1. Build and test every binary natively

- [x] 1.1 Add the `bun-linux-x64-musl` and `bun-linux-arm64-musl` targets to `scripts/build-binary.ts`; verify both compile locally with Bun 1.4.5 and pass `scripts/smoke-binary.ts` in `node:26-alpine` with `apk add ffmpeg`
- [x] 1.2 Write `.github/workflows/binaries.yml` (six native legs, Bun 1.4.5, ad-hoc re-sign and `codesign -v` on macOS, smoke test, `.sha256` and upload last); verify with actionlint
- [x] 1.3 Make `ci.yml`'s `binary` job call it; verify the pull request shows six green legs with `codesign -v` and Bun 1.4.5 in the logs

## 2. Publish only what was tested

- [x] 2.1 Rewrite `release.yml` as `check` (tag on `main`, escaped version in the notes awk) → `binaries` → `publish` (write and attestation permissions only there; a draft release, the exact asset-name list, `actions/attest-build-provenance`, then publishing the draft; `workflow_dispatch` with a `tag` input for re-runs; count six, `sha256sum -c`, `checksums.txt`, refuse an existing release) and add `.github/release-notes-preamble.md`; verify with actionlint, and in a scratch clone verify that the `check` commands give notes starting with the preamble and that the `publish` checks fail on a corrupted or missing file

## 3. install.sh

- [x] 3.1 Rewrite `install.sh`: `main "$@"`, flags and `--help`, step lines, colour and progress only on a terminal and never with `NO_COLOR`, the error table with its exit codes, the Rosetta shell, the Intel Mac refusal, checks before downloading (macOS 13, SSE4.2, Alpine's libstdc++/libgcc, `HOME`), same-version/upgrade/downgrade with `--force`, a warning when another binary shadows it, `GITHUB_PATH`, `CI=true`, curl/wget retries, the missing-asset message, marked profile lines with `ZDOTDIR` and the bash file choice, the MCP hand-off lines, the loader choice under `SHORTS_SYSTEM_ROOT`, the tag from the redirect, `SHORTS_DOWNLOAD_URL` as a URL or folder, the in-folder rename, the `--version` check, the PATH prompt with `SHORTS_MODIFY_PATH`, the closing lines, and the traps; verify `shellcheck -s sh`, and `sh -n` under dash and busybox
- [x] 3.2 Write `scripts/install.test.ts` (each flag and an unknown one, flag over variable, same version, upgrade and downgrade messages, `--force`, a shadowing binary, `GITHUB_PATH`, missing Alpine libraries, macOS 12, no SSE4.2, `HOME` unset, an unwritable profile still exiting 0, marked lines with `ZDOTDIR` and bash on macOS, each error's message and exit code, no terminal means no prompt and a last line with the absolute path, `NO_COLOR`, an Intel Mac, glibc, musl and no-loader roots, both loaders present, the Rosetta shell, pinned and latest tags, a checksum mismatch, an unwritable folder, a folder with a space, a binary that won't start, `SHORTS_MODIFY_PATH` yes and no per shell and OS, no terminal, no duplicate line); verify the tests fail against today's install.sh where behaviour changed, and pass after 3.1
- [x] 3.3 Rewrite `uninstall.sh` (`main`, safe without `HOME`, folders from `config show --json` with OS defaults as fallback, removes the binary, `.old`, marked profile lines, the fish conf.d file and the cache; the data question defaulting to no, listing folders, post count and size, Trash or `gio trash` when present; `--purge` only with a terminal and a typed confirmation, `--keep-data`; never folders not named `shorts-studio`, outbox, notes or outside home; exit 0 when nothing is there); verify with unit tests in `scripts/install.test.ts`

## 4. install.ps1 and uninstall.ps1

- [x] 4.1 Rewrite `install.ps1`: `& { }` with parameters, the same step lines, error table and exit codes as install.sh, TLS 1.2, no progress bar, refuse 32-bit, the ARM64 note, the tag from the redirect, `SHORTS_DOWNLOAD_URL`, the `.old` rename, Windows build 17763, retries with the default proxy's credentials, the vanished-file message, same-version and upgrade messages, `GITHUB_PATH`, the MCP hand-off lines, `--version`, the raw-registry PATH with the prompt and `SHORTS_MODIFY_PATH`, and the closing lines; verify it parses under `nix run nixpkgs#powershell`
- [x] 4.2 Rewrite `uninstall.ps1` with the same flow (`-Purge`, `-KeepData`, `SHORTS_UNINSTALL_DATA`, the Recycle Bin, the raw-registry PATH removal, `.old`); verify it parses, and in CI that it keeps data without a terminal and refuses `-Purge` there

## 5. Installer CI

- [x] 5.1 Add `installer-unix` to `ci.yml` (amd64 and arm64 runners × `ubuntu:24.04`, `debian:12`, `alpine:3.22`, `busybox:musl`, the pull request's binaries through `SHORTS_DOWNLOAD_URL`, install twice, `--version`, uninstall; Alpine gets `-musl`, busybox is refused; one real published install; shellcheck); verify the jobs are green on the pull request
- [x] 5.2 Add `installer-windows` to `ci.yml` under `powershell` and `pwsh` (seeded `%USERPROFILE%` entry, `Get-Content -Raw | iex`, one PATH entry, the seed kept, a second install while `mcp serve` runs, uninstall, `SHORTS_MODIFY_PATH=no` leaves PATH alone, exit codes 3 and 6, one real published install); verify the jobs are green on the pull request

## 6. Verification map and docs

- [x] 6.1 Add an `install` flow and put `binaries.yml` in the `binary` and `release` flows of `scripts/verify-flows.ts`; verify `verify-flows.test.ts` passes
- [x] 6.2 Update the README (install table, `gh attestation verify`, the Defender note, exit codes, "Works on" floors, browser quarantine, PATH prompt), CONTRIBUTING's release paragraph, the release skill (assets, notes preamble, draft-then-publish, `gh attestation verify`, re-runs, cut a release right after this merges, the tag ruleset check) with `pnpm skills:sync`, and `CHANGELOG.md` `[Unreleased]`; verify `pnpm check-links` and `node scripts/skills-sync.ts --check`

## 7. Proof

- [x] 7.1 Install locally, never into real folders: containers on amd64 and arm64 with locally built binaries plus one real published release, and this Mac with a scratch `HOME` and install folder, answering the prompt through `script -q`; verify `codesign -dv` and the scratch `.zprofile`
- [x] 7.2 Run `pnpm check && pnpm check-types && pnpm test && pnpm check-links` and `openspec validate --all --strict`; verify all pass

## Workflow follow-up

- Archive the change on `main` after the merge.
- The next release (release skill, with the user's go) walks `publish` for real and checks the six assets.
