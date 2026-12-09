# Doctor and tools for anyone who installed the binary

Builds on: nothing

## Why

A new macOS user who installs the binary fails `doctor` straight away. Homebrew's `ffmpeg` has no libass, and every fix says `nix develop`, which only works in a clone of this repository. The formula that has libass, `ffmpeg-full`, is keg-only, so it isn't on PATH. An MCP server started by a GUI app gets a short PATH and may find no ffmpeg at all, with nothing to name one. Doctor also blocks users who chose Takumi text, though Takumi needs no libass, and several other fixes assume Nix or bash (`pip install` is refused under PEP 668, keys are set with `export` on Windows). Nothing warns when the posts or data folder sits in a synced folder, which the docs forbid. Found by the cross-platform review of 2026-12-08 (M1, M2, M3, C1, C5, and the keys half of W1); macOS comes first.

## What Changes

- **The ffmpeg to use can be named.** `tools.ffmpeg` and `tools.ffprobe` in `config.json` (or `SHORTS_TOOLS_FFMPEG`, `SHORTS_TOOLS_FFPROBE`) name absolute paths. ffprobe and ffplay default to the ones beside a named ffmpeg. Every program shorts-studio starts goes through that map.
- **Fixes per OS.** ffmpeg, ffprobe, zscale, aubio and yt-dlp fixes name the install for the machine they run on: Homebrew (`ffmpeg-full` plus the `tools.ffmpeg` line that names it) on macOS, apt on Debian and Ubuntu, winget on Windows, pipx for yt-dlp on Linux. `nix develop` is named only when shorts-studio runs from a clone. The `ass fonts` row says what to do instead of pointing back at doctor.
- **Takumi isn't blocked by libass.** With `render.text: "takumi"`, an ffmpeg without libass is a warning. With `ass` it still blocks, and the fix offers both ways out. ASS stays the default.
- **Doctor shows which ffmpeg it ran,** and where it came from (the setting, beside it, or PATH). When none is found, it lists the PATH it searched.
- **Synced folders warn.** A posts or data folder inside iCloud Drive, Dropbox, OneDrive or Google Drive is a warning that points at the outbox.
- **Keys per shell, and Windows Credential Manager.** The key fix gives the commands for the user's shell: `export`, fish's `set -gx`, or PowerShell. On Windows, a key not in the environment is read from Credential Manager (a generic credential named like the Keychain entry), as the Keychain is read on macOS.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: the setup check's ffmpeg rows, fixes and Takumi rule; a tool-path setting; a synced-folder warning; key fixes per shell; keys from Windows Credential Manager.

## Impact

- `packages/usecases/src/context.ts` (`tools` in `Config`), `packages/usecases/src/operations/config.ts` (folder and key rows), `packages/usecases/src/operations/source-download.ts` (yt-dlp fix text).
- `packages/providers/src/node.ts` (tool map, host, Credential Manager), `tool-fixes.ts` (new), `ffmpeg.ts`, `ffmpeg-clip.ts`, `ass-fonts.ts`, `aubio.ts`, `yt-dlp.ts`; `scripts/build-binary.ts` (marks the binary).
- `schemas/config.schema.json`, `docs/getting-started.md`, `CHANGELOG.md`.

Not part of this change: the installer and release, Windows CI and docs beyond keys and ffmpeg, folder defaults on Windows, musl, and switching `render.text` by itself.
