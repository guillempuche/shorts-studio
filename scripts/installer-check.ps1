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
    $output = & $Shell -NoProfile -Command $command 2>&1 | Out-String
    Write-Host $output
    return @{ Code = $LASTEXITCODE; Output = $output }
}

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
$run = Invoke-Script "install.ps1"
Check "installs with exit 0" ($run.Code -eq 0)
Check "the binary runs" ((& $Exe --version) -match [regex]::Escape($env:SHORTS_VERSION))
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

# An upgrade while an agent's MCP server runs from the installed file.
$start = New-Object Diagnostics.ProcessStartInfo $Exe, "mcp serve"
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.UseShellExecute = $false
$server = [Diagnostics.Process]::Start($start)
Start-Sleep -Seconds 2
Check "the MCP server is running" (-not $server.HasExited)
$run = Invoke-Script "install.ps1" "-Force"
Check "reinstalling while it runs succeeds" ($run.Code -eq 0 -and (Test-Path $Exe))
$server.StandardInput.Close()
$server.WaitForExit(10000) | Out-Null
if (-not $server.HasExited) { $server.Kill() }

$saved = $env:SHORTS_DOWNLOAD_URL
$env:SHORTS_DOWNLOAD_URL = Join-Path $env:RUNNER_TEMP "nowhere"
Check "a release that isn't there is exit 3" ((Invoke-Script "install.ps1" "-Force").Code -eq 3)
$env:SHORTS_DOWNLOAD_URL = $saved
$file = Join-Path $env:RUNNER_TEMP "a-file"
Set-Content $file "x"
Check "a folder that can't be written is exit 6" ((Invoke-Script "install.ps1" "-Dir '$file\sub'").Code -eq 6)

Check "-Purge without a terminal is refused with exit 2" ((Invoke-Script "uninstall.ps1" "-Purge").Code -eq 2)
Check "and removed nothing" (Test-Path $Exe)
$run = Invoke-Script "uninstall.ps1"
Check "uninstall exits 0" ($run.Code -eq 0)
Check "the binary is gone" (-not (Test-Path $Exe))
$entries = (Get-RawUserPath) -split ";"
Check "its PATH entry is gone" (-not ($entries -contains $Dir))
Check "the entry with a variable stayed as it was" ($entries -contains $seed)
