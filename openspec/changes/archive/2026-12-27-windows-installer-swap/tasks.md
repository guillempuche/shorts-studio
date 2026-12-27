# Tasks

## 1. install.ps1

- [x] 1.1 Replace the binary with `ReplaceFile`, wait for a held file, and undo a swap that stopped halfway; verify the check script holds the new file through an upgrade and a first install
- [x] 1.2 Keep each replaced binary under a name of its own and remove the leftovers; verify two upgrades in a row with both servers running
- [x] 1.3 Put back the binary an interrupted install moved aside, before downloading; verify it without a release to download
- [x] 1.4 Name the program that holds the file, and say the installed version still works; verify exit 6 with the installed file held throughout

## 2. uninstall.ps1

- [x] 2.1 Wait for a held file, remove the leftovers, and start no update check; verify with the installed file held and `CI` unset

## 3. Checks and docs

- [x] 3.1 Show the installer's whole output in `scripts/installer-check.ps1` when a check fails under PowerShell 5.1
- [x] 3.2 Run the check script on Windows with today's scripts, where the new checks fail, and with these, where they pass, in both PowerShells
- [x] 3.3 Add the fix to `CHANGELOG.md`
