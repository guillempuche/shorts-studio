<#
.SYNOPSIS
    Installs or upgrades shorts-studio on 64-bit Windows 10 (1809 or newer) or 11: checks this
    computer, downloads the build from GitHub Releases, checks its SHA-256, checks that it starts,
    then offers to put it on PATH.
.EXAMPLE
    irm https://raw.githubusercontent.com/guillempuche/shorts-studio/main/install.ps1 | iex
.EXAMPLE
    & ([scriptblock]::Create((irm https://raw.githubusercontent.com/guillempuche/shorts-studio/main/install.ps1))) -NoModifyPath
.NOTES
    Parameters (each also an environment variable; a parameter wins):
      -Version <tag>    $env:SHORTS_VERSION          a release tag (default: the latest)
      -Dir <folder>     $env:SHORTS_INSTALL_DIR      default: %LOCALAPPDATA%\Programs\shorts-studio
      -ModifyPath       $env:SHORTS_MODIFY_PATH=yes  add the folder to your PATH without asking
      -NoModifyPath     $env:SHORTS_MODIFY_PATH=no   never edit PATH
      -Force                                         reinstall even when that version is installed
    $env:SHORTS_DOWNLOAD_URL  a URL or a local folder holding the release's files, as a mirror
    Without a terminal (an agent, CI) it never asks and leaves PATH alone, and its last line is
    `shorts-studio <version> installed at <path>`. Exit codes, given when it runs as a file or
    without a terminal (typed into your own window, it leaves the window open instead):
      0 installed   1 this computer isn't supported   2 bad option   3 network or download
      4 checksum mismatch   5 installed file won't start   6 install folder or file can't be written
#>
param(
    [string]$Version = $env:SHORTS_VERSION,
    [string]$Dir = $env:SHORTS_INSTALL_DIR,
    [switch]$ModifyPath,
    [switch]$NoModifyPath,
    [switch]$Force
)

& {
    $ErrorActionPreference = "Stop"
    # Windows PowerShell 5.1 may offer GitHub only TLS 1.0, which it refuses.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    # 5.1 redraws its progress bar for every block, which makes a 140 MB download crawl.
    $ProgressPreference = "SilentlyContinue"

    $Repo = "guillempuche/shorts-studio"
    $Releases = "https://github.com/$Repo/releases"
    $Docs = "https://github.com/$Repo#install"
    $Asset = "shorts-studio-windows-x64.exe"
    $Interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected -and $env:CI -ne "true"

    # Throws rather than exits: the catch at the end decides whether exiting would close the
    # user's own window.
    function Stop-Install([int]$Code, [string]$What, [string]$Fix) {
        Write-Host "error: $What" -ForegroundColor Red
        if ($Fix) { Write-Host "  $Fix" }
        throw "shorts-studio-exit:$Code"
    }

    function Get-ProxyHint {
        foreach ($name in "HTTPS_PROXY", "https_proxy", "ALL_PROXY") {
            if ([Environment]::GetEnvironmentVariable($name)) { return " or the proxy in $name" }
        }
        return " or proxy"
    }

    function Get-StatusCode($ErrorRecord) {
        $response = $ErrorRecord.Exception.Response
        if ($response) { return [int]$response.StatusCode }
        return 0
    }

    # What Windows says while another program has a file open: access denied, sharing and lock
    # violations, then ReplaceFile's own three.
    $HeldCodes = 5, 32, 33, 1175, 1176, 1177

    # PowerShell wraps the .NET error that holds the Windows error code.
    function Get-WindowsCode($ErrorRecord) {
        return $ErrorRecord.Exception.GetBaseException().HResult -band 0xFFFF
    }

    # Runs a file step, trying again while another program has the file open. Nothing here can make
    # that program let go, and an antivirus does within moments, so waiting is the fix. MSBuild's
    # Copy does the same: https://learn.microsoft.com/visualstudio/msbuild/copy-task
    function Invoke-WhenFree([scriptblock]$Step, [int[]]$Codes = $HeldCodes, [int]$Seconds = 10) {
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $pause = 50
        $told = $false
        while ($true) {
            try { return & $Step } catch {
                if ((Get-WindowsCode $_) -notin $Codes -or $clock.Elapsed.TotalSeconds -ge $Seconds) { throw }
            }
            if (-not $told -and $clock.Elapsed.TotalSeconds -ge 2) {
                Write-Host "Waiting for another program to let go of shorts-studio.exe..."
                $told = $true
            }
            Start-Sleep -Milliseconds $pause
            $pause = [Math]::Min($pause * 2, 1000)
        }
    }

    # Puts the last replaced binary back when there's none under its own name, and says whether it
    # did. ReplaceFile moves the old file away before the new one in, and can stop in between.
    function Restore-Binary {
        if ([IO.File]::Exists($Target)) { return $false }
        # The time in each name sorts them by age. Installers before this one used the bare name, so
        # it counts as the oldest.
        $last = [IO.Directory]::GetFiles($InstallDir, "shorts-studio.exe*.old") |
            Sort-Object { $_ -ne "$Target.old" }, { $_ } | Select-Object -Last 1
        if (-not $last) { return $false }
        [IO.File]::Move($last, $Target)
        return $true
    }

    # Deletes a file if it can. "Access denied" isn't waited for: a copy still runs from the file.
    function Remove-IfFree([string]$File) {
        try { Invoke-WhenFree { [IO.File]::SetAttributes($File, "Normal"); [IO.File]::Delete($File) } -Codes 32, 33 -Seconds 3 } catch {}
    }

    # Deletes what earlier installs left, except files a copy still runs from or that belong to an
    # installer still at work (its process ID ends the name).
    function Remove-Leftovers {
        $files = @([IO.Directory]::GetFiles($InstallDir, "shorts-studio.exe*.old")) + @([IO.Directory]::GetFiles($InstallDir, ".shorts-studio.*.exe"))
        foreach ($file in $files) {
            $owner = if ($file -match "(\d+)\.(old|exe)$") { [int]$Matches[1] } else { $PID }
            if ($owner -ne $PID -and (Get-Process -Id $owner -ErrorAction SilentlyContinue)) { continue }
            Remove-IfFree $file
        }
    }

    # The programs that have a file open, as Windows' Restart Manager names them. Copies of
    # shorts-studio are left out: a running one doesn't stop its file being replaced.
    function Get-Holders([string]$File) {
        try {
            if (-not ("ShortsStudio.RestartManager" -as [type])) {
                Add-Type -Namespace ShortsStudio -Name RestartManager -MemberDefinition @"
[StructLayout(LayoutKind.Sequential)]
public struct UniqueProcess { public int Id; public System.Runtime.InteropServices.ComTypes.FILETIME Started; }
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct ProcessInfo {
    public UniqueProcess Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session;
    [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
}
[DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
static extern int RmStartSession(out uint session, int flags, System.Text.StringBuilder key);
[DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
static extern int RmRegisterResources(uint session, uint fileCount, string[] files, uint appCount, IntPtr apps, uint serviceCount, string[] services);
[DllImport("rstrtmgr.dll")]
static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] ProcessInfo[] list, ref uint reasons);
[DllImport("rstrtmgr.dll")]
static extern int RmEndSession(uint session);
public static ProcessInfo[] Using(string file) {
    uint session;
    if (RmStartSession(out session, 0, new System.Text.StringBuilder(33)) != 0) return new ProcessInfo[0];
    try {
        uint needed, count = 16, reasons = 0;
        ProcessInfo[] list = new ProcessInfo[count];
        if (RmRegisterResources(session, 1, new string[] { file }, 0, IntPtr.Zero, 0, null) != 0) return new ProcessInfo[0];
        if (RmGetList(session, out needed, ref count, list, ref reasons) != 0) return new ProcessInfo[0];
        Array.Resize(ref list, (int)count);
        return list;
    } finally { RmEndSession(session); }
}
"@
            }
            foreach ($holder in [ShortsStudio.RestartManager]::Using($File)) {
                $path = (Get-Process -Id $holder.Process.Id -ErrorAction SilentlyContinue).Path
                if ($path -and (Split-Path $path -Parent) -eq $InstallDir) { continue }
                "$($holder.Name) (process $($holder.Process.Id))"
            }
        } catch {}
    }

    function Stop-Removed {
        Stop-Install 5 "shorts-studio was removed right after it was downloaded." "Windows Security may have removed it: check its Protection history."
    }

    # Says why the new binary couldn't be put in place. Windows' error doesn't say which of the two
    # files is held, so this looks.
    function Stop-NotReplaced($ErrorRecord) {
        if (-not [IO.File]::Exists($staged)) { Stop-Removed }
        try { Restore-Binary | Out-Null } catch {}
        $code = Get-WindowsCode $ErrorRecord

        $keptNote = ""
        if ([IO.File]::Exists($Target)) { $keptNote = " The version already installed still works." }
        elseif ([IO.File]::Exists($backup)) { $keptNote = " Your version is safe in $backup`: rename it to shorts-studio.exe to keep using it." }

        if ($code -notin $HeldCodes) {
            Stop-Install 6 "Couldn't put the new shorts-studio.exe in $InstallDir ($($ErrorRecord.Exception.GetBaseException().Message))." "Run this again.$keptNote"
        }

        $newIsHeld = $false
        try { [IO.File]::Open($staged, "Open", "Read", "None").Close() } catch { $newIsHeld = $true }
        $holders = @(Get-Holders $(if ($newIsHeld) { $staged } else { $Target })) -join ", "
        if ($newIsHeld) {
            $who = if ($holders) { $holders } else { "Another program, probably an antivirus," }
            Stop-Install 6 "$who still has the new shorts-studio.exe open, so it can't be put in place." "Wait a minute, then run this again.$keptNote"
        }
        if ($holders) {
            Stop-Install 6 "Windows won't let the installer replace $Target`: $holders has it open." "Close it, then run this again. A running shorts-studio can stay open.$keptNote"
        }
        Stop-Install 6 "Windows won't let the installer replace $Target." "Check that you may change the file, and that no antivirus or backup is reading it, then run this again.$keptNote"
    }

    # The daily update check starts a copy of the file it runs from, which would then be in use.
    $savedNoUpdateCheck = $env:SHORTS_NO_UPDATE_CHECK
    try {
        $env:SHORTS_NO_UPDATE_CHECK = "1"
        # --- options ------------------------------------------------------------------------
        $Modify = $env:SHORTS_MODIFY_PATH
        if ($ModifyPath) { $Modify = "yes" }
        if ($NoModifyPath) { $Modify = "no" }
        if ($Modify -and $Modify -notin "yes", "no") { Stop-Install 2 "SHORTS_MODIFY_PATH must be yes or no, not `"$Modify`"." }
        $InstallDir = if ($Dir) { $Dir } else { Join-Path $env:LOCALAPPDATA "Programs\shorts-studio" }
        $InstallDir = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
        $Target = Join-Path $InstallDir "shorts-studio.exe"

        # --- this computer ------------------------------------------------------------------
        if (-not [Environment]::Is64BitOperatingSystem) {
            Stop-Install 1 "shorts-studio needs 64-bit Windows; this is 32-bit Windows."
        }
        $Build = [Environment]::OSVersion.Version.Build
        if ($Build -lt 17763) {
            Stop-Install 1 "shorts-studio needs Windows 10 version 1809 (build 17763) or newer; this is build $Build." "Update Windows in Settings -> Windows Update."
        }
        # The OS's own processor, also when this PowerShell runs emulated.
        $Cpu = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment").PROCESSOR_ARCHITECTURE
        if ($Cpu -eq "ARM64" -and $Build -lt 22000) {
            Stop-Install 1 "On an ARM processor, shorts-studio needs Windows 11: Windows 10 on ARM can't run x64 programs." "Update to Windows 11 in Settings -> Windows Update."
        }
        if ($Cpu -eq "ARM64") {
            Write-Host "Checking this computer... Windows on ARM: installing the x64 build, which Windows 11 runs under emulation."
        } else {
            Write-Host "Checking this computer... Windows, x64, build $Build"
        }
        try {
            New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
            $probe = Join-Path $InstallDir ".write-test-$PID"
            [IO.File]::WriteAllText($probe, "")
            Remove-Item -Force $probe
        } catch {
            Stop-Install 6 "Can't write to $InstallDir." "Choose another folder: -Dir <folder> (or `$env:SHORTS_INSTALL_DIR)."
        }
        try {
            if (Invoke-WhenFree { Restore-Binary }) { Write-Host "Put back $Target, which an interrupted install had moved aside." }
        } catch {}
        # Behind a company proxy, use the user's own sign-in.
        try { [Net.WebRequest]::DefaultWebProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch {}

        # --- which version -------------------------------------------------------------------
        $Source = $env:SHORTS_DOWNLOAD_URL
        $FromLatest = $false
        if (-not $Source) {
            if (-not $Version) {
                $FromLatest = $true
                # The redirect names the tag, without GitHub's rate-limited API.
                $location = $null
                for ($try = 1; $try -le 3 -and -not $location; $try++) {
                    try {
                        $request = [Net.HttpWebRequest]::Create("$Releases/latest")
                        $request.Method = "HEAD"
                        $request.AllowAutoRedirect = $false
                        $request.Timeout = 15000
                        $response = $request.GetResponse()
                        $location = $response.Headers["Location"]
                        $response.Close()
                    } catch [Net.WebException] {
                        # Some .NET versions answer a 302 with an exception rather than a response.
                        if ($_.Exception.Response) { $location = $_.Exception.Response.Headers["Location"] }
                    }
                }
                if (-not $location -or $location -notmatch "/tag/([^/]+)$") {
                    Stop-Install 3 "Couldn't find the latest release on GitHub." "Check your connection$(Get-ProxyHint), or name one: -Version v... (see $Releases)."
                }
                $Version = $Matches[1]
            }
            $Source = "$Releases/download/$Version"
        }

        $InstalledVersion = $null
        if (Test-Path $Target) {
            try { $InstalledVersion = ((& $Target --version 2>$null) -split " ")[-1] } catch {}
        }
        $Already = $Version -and $InstalledVersion -eq $Version -and -not $Force
        if ($Already) {
            Write-Host "shorts-studio $Version is already installed; nothing to download (-Force reinstalls it)."
        } else {
            if ($InstalledVersion -and $Version) {
                # v2026.12.8-1 compared as dates: year, month, day, then that day's release.
                $asVersion = { param($tag) [version]((@($tag.TrimStart("v") -split "[.-]") + @("0", "0", "0", "0"))[0..3] -join ".") }
                $old = & $asVersion $InstalledVersion
                $new = & $asVersion $Version
                if ($old -lt $new) { Write-Host "Upgrading shorts-studio $InstalledVersion -> $Version" }
                elseif ($old -gt $new) { Write-Host "Downgrading shorts-studio $InstalledVersion -> $Version" }
                else { Write-Host "Reinstalling shorts-studio $Version" }
            }

            # --- download ---------------------------------------------------------------------
            $Tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
            New-Item -ItemType Directory -Path $Tmp | Out-Null
            $staged = Join-Path $InstallDir ".shorts-studio.$PID.exe"
            $backup = "$Target.$([DateTime]::UtcNow.Ticks)-$PID.old"
            try {
                function Get-ReleaseFile([string]$Name) {
                    $out = Join-Path $Tmp $Name
                    if ($Source -notmatch "^https?://") {
                        $from = Join-Path ($Source -replace "^file://", "") $Name
                        if (-not (Test-Path $from)) { Stop-Install 3 "There's no $Name in $Source." }
                        Copy-Item $from $out
                        return $out
                    }
                    for ($try = 1; ; $try++) {
                        try {
                            Invoke-WebRequest -Uri "$Source/$Name" -OutFile $out -UseBasicParsing -TimeoutSec 600
                            return $out
                        } catch {
                            $status = Get-StatusCode $_
                            if ($status -eq 404) {
                                if ($FromLatest) { Stop-Install 3 "The latest release ($Version) has no $Name yet." "It comes with the next release; until then see $Releases." }
                                Stop-Install 3 "There's no $Name for $Version." "See the releases there are: $Releases"
                            }
                            if ($try -ge 3) { Stop-Install 3 "Couldn't download $Name ($($_.Exception.Message))." "Check your connection$(Get-ProxyHint), then run this again." }
                            Start-Sleep -Seconds 1
                        }
                    }
                }

                Write-Host "Downloading shorts-studio $(if ($Version) { $Version } else { "(latest)" }) for windows-x64..."
                $file = Get-ReleaseFile $Asset
                $sums = Get-ReleaseFile "checksums.txt"
                $line = Select-String -Path $sums -Pattern " \*?$([regex]::Escape($Asset))$"
                if (-not $line) { Stop-Install 4 "checksums.txt has no entry for $Asset." "Run this again; if it keeps happening, open an issue: https://github.com/$Repo/issues" }
                $expected = ($line.Line -split " ")[0].ToLower()
                $actual = (Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLower()
                if ($actual -ne $expected) {
                    Stop-Install 4 "The download of $Asset doesn't match its checksum." "Run this again. If it keeps happening, something is changing the download on the way: open an issue."
                }
                Write-Host "Checking the download... ok"

                # Next to the old one, checked to start, then swapped in, so a binary that won't start
                # never replaces one that does.
                Copy-Item $file $staged -Force
                # Windows won't replace or delete a read-only file, which a mirror's files may be.
                [IO.File]::SetAttributes($staged, "Normal")
                $started = $null
                # Under Stop, Windows PowerShell 5.1 turns anything the program writes to stderr into an error.
                $previous = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                try { $started = (& $staged --version 2>&1 | Out-String).Trim() } catch { $started = $_.Exception.Message }
                $code = $LASTEXITCODE
                $ErrorActionPreference = $previous
                if (-not [IO.File]::Exists($staged)) { Stop-Removed }
                if ($code -ne 0) {
                    Stop-Install 5 "shorts-studio was downloaded but doesn't start: $(($started -split "`n")[0])" "The systems it runs on: $Docs"
                }
                # A running shorts-studio (an agent's MCP server) can be renamed but not deleted, so
                # the old file is kept under a name of its own. ReplaceFile does both renames in one
                # call, and a file held by another program fails it before anything has moved.
                try {
                    Invoke-WhenFree {
                        if (-not [IO.File]::Exists($Target)) { [IO.File]::Move($staged, $Target); return }
                        [IO.File]::SetAttributes($Target, "Normal")
                        try { [IO.File]::Replace($staged, $Target, $backup, $true) } catch {
                            $failure = $_
                            try { Restore-Binary | Out-Null } catch {}
                            throw $failure
                        }
                    }
                } catch { Stop-NotReplaced $_ }
                Remove-Leftovers
                $Version = ($started -split " ")[-1]
                Write-Host "Installing... ok"
            } finally {
                # Also on Ctrl-C, whatever it interrupted.
                try { Restore-Binary | Out-Null } catch {}
                Remove-IfFree $staged
                Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
            }
        }

        # --- PATH -----------------------------------------------------------------------------
        $PathNote = ""
        if ($env:GITHUB_PATH -and $Modify -ne "no") {
            Add-Content -Path $env:GITHUB_PATH -Value $InstallDir
            Write-Host "Added $InstallDir to this GitHub Actions job's PATH."
        }
        # Read raw, so entries like %USERPROFILE%\bin keep their variable when written back.
        $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
        $raw = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $entries = @($raw -split ";" | Where-Object { $_ })
        $same = { param($entry) [Environment]::ExpandEnvironmentVariables($entry).TrimEnd('\') -eq $InstallDir }
        $onPath = @($entries | Where-Object { & $same $_ }).Count -gt 0
        if (-not $onPath) {
            $answer = $Modify
            if (-not $answer -and $Interactive) {
                $reply = Read-Host "Add $InstallDir to your PATH? [Y/n]"
                $answer = if ($reply -eq "" -or $reply -match "^(y|yes)$") { "yes" } else { "no" }
            }
            if ($answer -eq "yes") {
                $key.SetValue("Path", (($entries + $InstallDir) -join ";"), [Microsoft.Win32.RegistryValueKind]::ExpandString)
                # Tells Explorer, so new terminals see the change.
                if (-not ("ShortsStudio.Env" -as [type])) {
                    Add-Type -Namespace ShortsStudio -Name Env -MemberDefinition @"
[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
"@
                }
                $result = [UIntPtr]::Zero
                # HWND_BROADCAST (0xffff), WM_SETTINGCHANGE (0x1A), SMTO_ABORTIFHUNG (2), 5 s timeout.
                [ShortsStudio.Env]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, "Environment", 2, 5000, [ref]$result) | Out-Null
                $env:Path = "$InstallDir;$env:Path"
                Write-Host "Added $InstallDir to your PATH; it works in this window and new ones."
                $PathNote = "new"
            } else {
                Write-Host "$InstallDir isn't on your PATH. To add it, run:"
                Write-Host "  [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';$InstallDir', 'User')"
                $PathNote = "missing"
            }
        }
        $key.Close()
        $found = (Get-Command shorts-studio -ErrorAction SilentlyContinue | Select-Object -First 1).Source
        if ($found -and $found -ne $Target) {
            Write-Host "warning: this shell still runs $found, which comes earlier on PATH than $Target." -ForegroundColor Yellow
        }

        # --- the end --------------------------------------------------------------------------
        Write-Host ""
        Write-Host "If an agent runs shorts-studio mcp serve, restart it to use this version."
        Write-Host "To connect Claude Code: claude mcp add shorts-studio -- `"$Target`" mcp serve"
        $doctor = if ($PathNote -eq "missing") { "& `"$Target`" doctor" } else { "shorts-studio doctor" }
        Write-Host "Next: $doctor   (it checks ffmpeg and your API keys, and says how to fix what's missing)"
        Write-Host "shorts-studio $Version installed at $Target"
        $global:LASTEXITCODE = 0
    } catch {
        if ("$_" -notmatch "^shorts-studio-exit:(\d+)$") { throw }
        $code = [int]$Matches[1]
        $global:LASTEXITCODE = $code
        # Typed into the user's own window, exit would close it; elsewhere the code is the answer.
        if ($PSCommandPath -or -not $Interactive) { exit $code }
    } finally {
        $env:SHORTS_NO_UPDATE_CHECK = $savedNoUpdateCheck
    }
}
