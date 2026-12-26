# A Windows install that never loses the working binary

Builds on: nothing

## Why

On Windows a program that has a file open can stop it being renamed. Right after `install.ps1` runs the new `.exe` once to check that it starts, Windows or an antivirus often still has it open. In 5 of 166 CI jobs that made the last rename fail. Users can meet it too, and it costs them more than a red job: by then the old binary has already been renamed away, so a failed upgrade leaves no `shorts-studio.exe` at all.

Two more ways the same lines fail: a second upgrade while an agent still runs the version before the first one, and an uninstall whose own look at the settings starts the daily update check from the file it is about to delete.

## What Changes

- **One swap.** `install.ps1` replaces the binary with Windows' own replace-file call instead of two renames, and undoes it if it stops halfway.
- **A short wait for a held file.** Up to 10 seconds, saying what it waits for. Then exit 6 with the old version still working and, when Windows can tell, the program to close.
- **An interrupted upgrade repairs itself.** The next run puts the old binary back before doing anything else.
- **Upgrades in a row.** Each replaced binary gets a name of its own, so an older copy still running never blocks the next upgrade. Leftovers go once nothing uses them.
- **`uninstall.ps1`** waits for a held file the same way, removes the leftovers, and neither script starts the update check.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `distribution`: what an install or upgrade on Windows does when a file is held, when it's stopped halfway, and when older copies still run.

## Impact

- Changed: `install.ps1`, `uninstall.ps1`, `scripts/installer-check.ps1`, `CHANGELOG.md`.
- README's command fetches both scripts from `main`, so this reaches Windows users when it merges, not at the next release.

Not part of this change: `install.sh`, where a rename over a running file already works in one step.
