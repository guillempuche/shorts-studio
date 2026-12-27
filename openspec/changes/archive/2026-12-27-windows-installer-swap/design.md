# Design

## What was measured

On GitHub's Windows runners, on 2026-12-26, in Windows PowerShell 5.1 and PowerShell 7:

- Renaming a new `.exe` right after it ran once failed in 22 of 1,408 tries, held for up to 2.5 seconds. Windows named the holder in 20 of them: `provjobd.exe`, a process of the runner's own. On a user's machine an antivirus does the same kind of thing.
- With the new file held open, the `install.ps1` before this change exited 1 and left no `shorts-studio.exe`.
- `ReplaceFile` works over a running `.exe`, and again while both older copies run. When either file is held, it fails with both still under their own names.

## Decisions

**`ReplaceFile`, not two renames.** `[IO.File]::Replace` is in both .NET Framework and .NET, so it needs no added C#. Its [documentation](https://learn.microsoft.com/windows/win32/api/winbase/nf-winbase-replacefilew) says what each failure leaves: only error 1177 leaves the old file under its backup name, and the installer then puts it back. It is stricter than a rename about the new file (no other program may have it open at all), which the wait covers.

**A bounded wait.** The installer can't make another program close a file. Microsoft's own build tool waits too: MSBuild's Copy task has [`Retries` and `RetryDelayMilliseconds`](https://learn.microsoft.com/visualstudio/msbuild/copy-task), for a file someone else is using right now. Ten seconds is four times the longest hold measured. "Access denied" is waited for as well, as `renameIntoPlace` in `packages/kernel/src/application/files.ts` does: the folder has already been proven writable by then.

**Restart Manager to name the program.** It is the Windows API installers use for this, and it runs only once the wait has failed. Copies of shorts-studio are left out, since they don't stand in the way.

## Considered and left out

- **A retry around the two renames.** It would turn CI green and leave the user without a binary for the whole wait.
- **Checking the new file in the temp folder and copying it in.** Company policies often block running from there, and the copy can be held just the same.
- **A folder per version with a launcher.** It has no gap at all, but moves the binary, PATH and every agent's config.

## Risk

A power cut between the two steps inside `ReplaceFile` can still leave only the backup name. The next run of the installer puts it back.
