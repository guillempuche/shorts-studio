<#
.SYNOPSIS
    Runs install.ps1 and uninstall.ps1 the way a user or an agent would, and checks what they
    did to the binary and to the user's PATH. CI runs it on windows-latest under Windows
    PowerShell 5.1 and PowerShell 7 (.github/workflows/ci.yml, installer-windows), with the pull
    request's own binary in $env:SHORTS_DOWNLOAD_URL and its version in $env:SHORTS_VERSION.
    It changes the user's PATH, so run it only on a throwaway machine.
#>
$ErrorActionPreference = "Stop"
$Shell = (Get-Process -Id $PID).Path
$Root = Split-Path $PSScriptRoot -Parent
$Dir = Join-Path $env:RUNNER_TEMP "shorts bin"
$env:SHORTS_INSTALL_DIR = $Dir
$Exe = Join-Path $Dir "shorts-studio.exe"

function Check([string]$What, [bool]$Ok) {
    if ($Ok) { Write-Host "ok: $What" } else { Write-Host "FAILED: $What" -ForegroundColor Red; exit 1 }
}

# As `irm ... | iex` runs it, in a PowerShell of its own, so its exit code is the process's.
function Invoke-Script([string]$Script, [string]$Arguments = "") {
    $path = Join-Path $Root $Script
    $command = if ($Arguments) { "& ([scriptblock]::Create((Get-Content -Raw '$path'))) $Arguments" } else { "Get-Content -Raw '$path' | iex" }
    # Under Stop, Windows PowerShell 5.1 ends this script at the other one's first line on stderr.
    $ErrorActionPreference = "Continue"
    $output = & $Shell -NoProfile -Command $command 2>&1 | Out-String
    Write-Host $output
    return @{ Code = $LASTEXITCODE; Output = $output }
}

# Starts a PowerShell of its own that runs $Code, and returns the process.
function Start-Helper([string]$Code) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Code))
    return Start-Process $Shell "-NoProfile -EncodedCommand $encoded" -PassThru -WindowStyle Hidden
}

function Wait-Until([string]$What, [scriptblock]$Condition) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (-not (& $Condition)) {
        if ($clock.Elapsed.TotalSeconds -gt 30) { Check $What $false }
        Start-Sleep -Milliseconds 50
    }
}

# Repeats a file step while something on the runner has the file open for a moment, as GitHub's
# own process watcher does with a program that just ran.
function Invoke-Soon([string]$What, [scriptblock]$Step) { Wait-Until $What { try { & $Step; $true } catch { $false } } }

$Mark = Join-Path $env:RUNNER_TEMP "held"

# Holds the first file that matches $Pattern in the install folder open for $Seconds once it can,
# letting others read and run it but not rename it, as an antivirus does. Writes $Mark when it holds.
# Returns once it is watching: PowerShell can take longer to start than an install takes to finish.
function Start-Holder([string]$Pattern, [int]$Seconds) {
    Remove-Item $Mark, "$Mark.ready" -ErrorAction SilentlyContinue
    $holder = Start-Helper @"
Set-Content '$Mark.ready' ''
while (`$true) {
    foreach (`$file in [IO.Directory]::GetFiles('$Dir', '$Pattern')) {
        try { `$held = [IO.File]::Open(`$file, 'Open', 'Read', 'Read') } catch { continue }
        Set-Content '$Mark' `$file
        Start-Sleep $Seconds
        exit
    }
    Start-Sleep -Milliseconds 5
}
"@
    Wait-Until "the program that will hold the file is watching" { Test-Path "$Mark.ready" }
    return $holder
}

function Start-Server {
    $start = New-Object Diagnostics.ProcessStartInfo $Exe, "mcp serve"
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.UseShellExecute = $false
    $server = [Diagnostics.Process]::Start($start)
    Start-Sleep -Seconds 2
    Check "the MCP server is running" (-not $server.HasExited)
    return $server
}

function Stop-Server($Server) {
    $Server.StandardInput.Close()
    $Server.WaitForExit(10000) | Out-Null
    if (-not $Server.HasExited) { $Server.Kill() }
}

function Test-Runs { return [bool]((Test-Path $Exe) -and ((& $Exe --version) -match [regex]::Escape($env:SHORTS_VERSION))) }

# What an install may leave in its folder: the binary alone.
function Get-Strays { return (Get-ChildItem -Force $Dir | Where-Object Name -ne "shorts-studio.exe" | ForEach-Object Name) -join ", " }

function Get-RawUserPath {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment")
    try { return [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } finally { $key.Close() }
}

# A user PATH entry with a variable in it, which must survive both scripts untouched.
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
$seed = "%USERPROFILE%\seed"
$key.SetValue("Path", ((@((Get-RawUserPath) -split ";" | Where-Object { $_ }) + $seed) -join ";"), [Microsoft.Win32.RegistryValueKind]::ExpandString)
$key.Close()

$env:SHORTS_MODIFY_PATH = "no"
# A mirror's files may be read-only, and copies of them are too.
Get-ChildItem $env:SHORTS_DOWNLOAD_URL -File | ForEach-Object { $_.IsReadOnly = $true }
$run = Invoke-Script "install.ps1"
Check "installs with exit 0" ($run.Code -eq 0)
Check "the binary runs" (Test-Runs)
$last = $run.Output.Trim() -split "`r?`n" | Select-Object -Last 1
Check "the last line names the path" ($last -eq "shorts-studio $env:SHORTS_VERSION installed at $Exe")
Check "SHORTS_MODIFY_PATH=no leaves PATH alone" (-not ((Get-RawUserPath) -split ";" -contains $Dir))

$env:SHORTS_MODIFY_PATH = "yes"
$run = Invoke-Script "install.ps1"
Check "the same version again downloads nothing" ($run.Output -match "already installed")
$entries = (Get-RawUserPath) -split ";"
Check "the folder is on the user's PATH once" (@($entries | Where-Object { $_ -eq $Dir }).Count -eq 1)
Check "the entry with a variable is still unexpanded" ($entries -contains $seed)
Invoke-Script "install.ps1" | Out-Null
Check "a second PATH edit adds nothing" (@(((Get-RawUserPath) -split ";") | Where-Object { $_ -eq $Dir }).Count -eq 1)

# Two upgrades in a row while agents' MCP servers run from the files they replace.
$first = Start-Server
$run = Invoke-Script "install.ps1" "-Force"
Check "reinstalling while it runs succeeds" ($run.Code -eq 0 -and (Test-Runs))
$second = Start-Server
$run = Invoke-Script "install.ps1" "-Force"
Check "again, while a server from each earlier copy runs, succeeds" ($run.Code -eq 0 -and (Test-Runs))
Check "and both servers are still running" (-not $first.HasExited -and -not $second.HasExited)
Stop-Server $first
Stop-Server $second
[IO.File]::SetAttributes($Exe, "ReadOnly")
$run = Invoke-Script "install.ps1" "-Force"
Check "a read-only installed file is replaced" ($run.Code -eq 0 -and (Test-Runs))
Check "and the copies the servers ran from are removed" (-not (Get-Strays))

# The new file held open once it was checked, for longer than any one try.
$holder = Start-Holder ".shorts-studio.*.exe" 6
$run = Invoke-Script "install.ps1" "-Force"
Check "an upgrade waits for a held new file" ((Test-Path $Mark) -and $run.Code -eq 0 -and $run.Output -match "Waiting for another program" -and (Test-Runs))
$holder.WaitForExit()

Invoke-Soon "removing the binary" { [IO.File]::Delete($Exe) }
$holder = Start-Holder ".shorts-studio.*.exe" 6
$run = Invoke-Script "install.ps1"
Check "so does a first install" ((Test-Path $Mark) -and $run.Code -eq 0 -and (Test-Runs))
$holder.WaitForExit()

# The installed file held for longer than the installer waits.
$holder = Start-Holder "shorts-studio.exe" 120
Wait-Until "the installed file is held" { Test-Path $Mark }
$run = Invoke-Script "install.ps1" "-Force"
Check "an installed file that stays held is exit 6" ($run.Code -eq 6)
Check "naming the program to close" ($run.Output -match "\(process $($holder.Id)\) has it open")
Check "with the installed version working and nothing left behind" ((Test-Runs) -and -not (Get-Strays))

# An installer killed while it waits, then the state a stop inside the swap itself would leave.
$killed = Start-Helper "& ([scriptblock]::Create((Get-Content -Raw '$(Join-Path $Root "install.ps1")'))) -Force"
Wait-Until "the installer to kill has its new file" { [IO.Directory]::GetFiles($Dir, ".shorts-studio.*.exe") }
Start-Sleep -Seconds 5
Check "it was still waiting" (-not $killed.HasExited)
$killed.Kill()
$killed.WaitForExit()
Check "killing the installer leaves the installed version working" (Test-Runs)
$holder.Kill()
$holder.WaitForExit()
Invoke-Soon "moving the binary aside" { [IO.File]::Move($Exe, "$Exe.1-1.old") }

$saved = $env:SHORTS_DOWNLOAD_URL
$env:SHORTS_DOWNLOAD_URL = Join-Path $env:RUNNER_TEMP "nowhere"
Check "a release that isn't there is exit 3" ((Invoke-Script "install.ps1" "-Force").Code -eq 3)
Check "after putting back the binary an interrupted install moved aside" (Test-Runs)
$env:SHORTS_DOWNLOAD_URL = $saved
$file = Join-Path $env:RUNNER_TEMP "a-file"
Set-Content $file "x"
Check "a folder that can't be written is exit 6" ((Invoke-Script "install.ps1" "-Dir '$file\sub'").Code -eq 6)

Check "-Purge without a terminal is refused with exit 2" ((Invoke-Script "uninstall.ps1" "-Purge").Code -eq 2)
Check "and removed nothing" (Test-Path $Exe)

# As on a user's machine, where CI isn't set and shorts-studio checks for updates once a day.
$env:CI = $null
$env:SHORTS_CACHE_DIR = Join-Path $env:RUNNER_TEMP "cache"
# shorts-studio writes this file before it starts a check, so without it none started. The folder
# alone says nothing: other commands use it too.
$UpdateFile = Join-Path $env:SHORTS_CACHE_DIR "update-check.json"
$env:SHORTS_UNINSTALL_DATA = "keep"
Check "reinstalling outside CI exits 0" ((Invoke-Script "install.ps1" "-Force").Code -eq 0)
Check "and removes what the killed installer left" (-not (Get-Strays))
Check "an install starts no update check" (-not (Test-Path $UpdateFile))
[IO.File]::SetAttributes($Exe, "ReadOnly")
$holder = Start-Holder "shorts-studio.exe" 4
Wait-Until "the installed file is held" { Test-Path $Mark }
$run = Invoke-Script "uninstall.ps1"
Check "uninstall exits 0" ($run.Code -eq 0)
Check "the binary is gone, once the program holding it let go" (-not (Test-Path $Exe))
Check "and so is its folder" (-not (Test-Path $Dir))
Check "an uninstall starts no update check" (-not (Test-Path $UpdateFile))
$entries = (Get-RawUserPath) -split ";"
Check "its PATH entry is gone" (-not ($entries -contains $Dir))
Check "the entry with a variable stayed as it was" ($entries -contains $seed)
