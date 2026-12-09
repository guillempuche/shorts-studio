# Holds a file open the way a video player does on Windows: others may read it, but not replace
# or delete it. Prints a line once it is open, and lets go when a line comes in on stdin.
# scripts/smoke-binary.ts uses it to render over a draft.mp4 that is being watched.
#   powershell -NoProfile -File scripts/smoke-hold-file.ps1 -Path <file>

param([Parameter(Mandatory)] [string] $Path)
$ErrorActionPreference = 'Stop'

$file = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
[Console]::Out.WriteLine("held $Path")
[Console]::Out.Flush()
[void][Console]::In.ReadLine()
$file.Close()
