# Starts shorts-studio on a console of its own, then presses Ctrl-C there once a file it writes
# has bytes in it, as a person at the terminal would. Windows has no signals to send another
# process, so this is how scripts/smoke-binary.ts interrupts a render there. Prints the command's
# exit code, or what went wrong instead.
#   $env:SMOKE_ARGS = '["draft","render","--post","…"]'
#   powershell -NoProfile -File scripts/smoke-ctrl-c.ps1 -Exe <shorts-studio.exe> -WaitFor <file>

param(
	[Parameter(Mandatory)] [string] $Exe,
	[Parameter(Mandatory)] [string] $WaitFor
)
$ErrorActionPreference = 'Stop'

Add-Type -Namespace Smoke -Name Console -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool FreeConsole();
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool AttachConsole(uint processId);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetConsoleCtrlHandler(System.IntPtr handler, bool add);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool GenerateConsoleCtrlEvent(uint ctrlEvent, uint processGroupId);
'@

# A process inherits "ignore Ctrl-C" from the one that starts it, and a CI runner may start this
# script with it set: clear it, so the command below reacts to Ctrl-C as it would in a terminal.
[void][Smoke.Console]::SetConsoleCtrlHandler([IntPtr]::Zero, $false)

# The arguments come in an environment variable: PowerShell 5.1 mangles quotes in its own. They
# hold no spaces, and Start-Process takes them as one line.
$arguments = (ConvertFrom-Json $env:SMOKE_ARGS) -join ' '
# Start-Process opens a new console, so the Ctrl-C below reaches the command and its ffmpeg, and
# not whoever started this script.
$proc = Start-Process -FilePath $Exe -ArgumentList $arguments -WindowStyle Hidden -PassThru
# Holding the handle keeps the exit code readable once the process is gone.
$null = $proc.Handle

$deadline = (Get-Date).AddSeconds(120)
while (-not ((Test-Path -LiteralPath $WaitFor) -and (Get-Item -LiteralPath $WaitFor).Length -gt 0)) {
	if ($proc.HasExited) { Write-Output "exited $($proc.ExitCode) before writing $WaitFor"; exit 0 }
	if ((Get-Date) -gt $deadline) {
		Stop-Process -Id $proc.Id -Force
		Write-Output "never started writing $WaitFor"
		exit 0
	}
	Start-Sleep -Milliseconds 100
}

# Only now, after the start, so the command doesn't inherit it: this script ignores the Ctrl-C it
# is about to send.
[void][Smoke.Console]::FreeConsole()
if (-not [Smoke.Console]::AttachConsole([uint32]$proc.Id)) {
	throw "AttachConsole failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
}
[void][Smoke.Console]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
# CTRL_C_EVENT (0) to group 0: every process on this console.
if (-not [Smoke.Console]::GenerateConsoleCtrlEvent(0, 0)) {
	throw "GenerateConsoleCtrlEvent failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
}

if (-not $proc.WaitForExit(120000)) {
	Stop-Process -Id $proc.Id -Force
	Write-Output "still running 120 s after Ctrl-C"
	exit 0
}
Write-Output $proc.ExitCode
