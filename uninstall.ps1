<#
.SYNOPSIS
    Removes shorts-studio from Windows: the binary, its PATH entry and its cache. Then it asks
    whether to delete your posts, settings and spend ledger too (no, unless you say yes), and puts
    them in the Recycle Bin.
.EXAMPLE
    irm https://raw.githubusercontent.com/guillempuche/shorts-studio/main/uninstall.ps1 | iex
.NOTES
    Parameters (each also an environment variable; a parameter wins):
      -Dir <folder>   $env:SHORTS_INSTALL_DIR          where the binary is
      -KeepData       $env:SHORTS_UNINSTALL_DATA=keep  keep posts and settings without asking
      -Purge          delete them too: only with you at a terminal, which still asks you to type
                      "delete". Deleting your posts and ledger is your decision, not an agent's.
    It never deletes a folder that isn't shorts-studio's own (one you chose with
    SHORTS_POSTS_DIR, say), the outbox or notes folders, or anything outside your user folder.
#>
param(
    [string]$Dir = $env:SHORTS_INSTALL_DIR,
    [switch]$KeepData,
    [switch]$Purge
)

& {
    $ErrorActionPreference = "Stop"
    $Interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected -and $env:CI -ne "true"
    $InstallDir = if ($Dir) { $Dir } else { Join-Path $env:LOCALAPPDATA "Programs\shorts-studio" }
    $InstallDir = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
    $Target = Join-Path $InstallDir "shorts-studio.exe"
    $UserFolder = $env:USERPROFILE.TrimEnd('\')

    $choice = if ($Purge) { "purge" } elseif ($KeepData -or $env:SHORTS_UNINSTALL_DATA -eq "keep") { "keep" } else { "" }
    if ($choice -eq "purge" -and -not $Interactive) {
        Write-Host "error: Deleting your posts and spend ledger is your decision, so -Purge needs you at a terminal." -ForegroundColor Red
        Write-Host "  Run it in your own terminal."
        $global:LASTEXITCODE = 2
        if ($PSCommandPath -or -not $Interactive) { exit 2 }
        return
    }

    # The folders, from the binary when it answers (so SHORTS_DATA_DIR and the others count),
    # plus the defaults: today's and the one releases before 2026-12-10 used.
    $candidates = [Collections.Generic.List[string]]::new()
    $cache = Join-Path $env:LOCALAPPDATA "shorts-studio\cache"
    if (Test-Path $Target) {
        # The daily update check would start a copy of the very file this is about to delete.
        $savedNoUpdateCheck = $env:SHORTS_NO_UPDATE_CHECK
        try {
            $env:SHORTS_NO_UPDATE_CHECK = "1"
            $paths = ((& $Target config show --json 2>$null) | ConvertFrom-Json).result.paths
            if ($paths) { $candidates.Add($paths.data); $candidates.Add($paths.posts); $cache = $paths.cache }
        } catch {} finally { $env:SHORTS_NO_UPDATE_CHECK = $savedNoUpdateCheck }
    }
    $candidates.Add((Join-Path $UserFolder "shorts-studio"))
    $candidates.Add((Join-Path $env:APPDATA "shorts-studio"))

    # --- the program ----------------------------------------------------------------------------
    # Deletes a file, trying again for up to 10 seconds while another program has it open (sharing
    # and lock violations), as an antivirus may just after it ran. install.ps1 says why waiting is
    # the fix.
    # A copy that is running answers "access denied" instead, and only its user can close it.
    function Remove-WhenFree([string]$File) {
        $clock = [Diagnostics.Stopwatch]::StartNew()
        while ($true) {
            if (-not [IO.File]::Exists($File)) { return }
            # A read-only file can't be deleted.
            try { [IO.File]::SetAttributes($File, "Normal"); [IO.File]::Delete($File); return } catch {
                $code = $_.Exception.GetBaseException().HResult -band 0xFFFF
                if ($code -notin 32, 33 -or $clock.Elapsed.TotalSeconds -ge 10) { throw }
            }
            Start-Sleep -Milliseconds 200
        }
    }

    # The binary, and what installs left beside it: replaced copies and files being checked.
    function Get-Installed {
        if (-not [IO.Directory]::Exists($InstallDir)) { return }
        foreach ($name in "shorts-studio.exe", "shorts-studio.exe*.old", ".shorts-studio.*.exe") { [IO.Directory]::GetFiles($InstallDir, $name) }
    }

    $installed = @(Get-Installed)
    foreach ($file in $installed) {
        try {
            Remove-WhenFree $file
            Write-Host "Removed $file"
        } catch {
            Write-Host "Couldn't remove ${file}: quit the programs using it, such as an agent running its MCP server, and run this again." -ForegroundColor Yellow
        }
    }
    if (-not (Test-Path $Target)) {
        if ((Test-Path $InstallDir) -and -not (Get-ChildItem $InstallDir -Force)) { Remove-Item -Force $InstallDir }
    }
    # Read and written raw, so the user's other entries keep their %VARIABLES%.
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
    $raw = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $entries = @($raw -split ";" | Where-Object { $_ })
    $kept = @($entries | Where-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') -ne $InstallDir })
    if ($kept.Count -ne $entries.Count) {
        $key.SetValue("Path", ($kept -join ";"), [Microsoft.Win32.RegistryValueKind]::ExpandString)
        Write-Host "Removed $InstallDir from your PATH"
    }
    $key.Close()
    if (-not $installed -and $entries.Count -eq $kept.Count) {
        Write-Host "No shorts-studio at $Target (use -Dir if you installed it elsewhere)."
    }

    # Only folders this tool made: inside the user folder, and named shorts-studio (or its cache).
    function Test-Ours([string]$Folder) {
        $full = [IO.Path]::GetFullPath($Folder).TrimEnd('\')
        if (-not $full.StartsWith("$UserFolder\", [StringComparison]::OrdinalIgnoreCase)) { return $false }
        $leaf = Split-Path $full -Leaf
        return $leaf -eq "shorts-studio" -or ($leaf -eq "cache" -and (Split-Path (Split-Path $full -Parent) -Leaf) -eq "shorts-studio")
    }

    if ($cache -and (Test-Path $cache)) {
        if (Test-Ours $cache) {
            Remove-Item -Recurse -Force $cache
            $parent = Split-Path $cache -Parent
            if ((Split-Path $parent -Leaf) -eq "shorts-studio" -and -not (Get-ChildItem $parent -Force)) { Remove-Item -Force $parent }
            Write-Host "Removed the cache, $cache (shorts-studio makes it again if needed)"
        } else {
            Write-Host "Kept the cache folder you chose, ${cache}: delete it yourself if you want."
        }
    }

    # --- your data ------------------------------------------------------------------------------
    $existing = @($candidates | Where-Object { $_ -and (Test-Path $_) } | ForEach-Object { [IO.Path]::GetFullPath($_).TrimEnd('\') } | Select-Object -Unique)
    # Posts inside the data folder go with it.
    $folders = @($existing | Where-Object { $f = $_; -not ($existing | Where-Object { $f.StartsWith("$_\", [StringComparison]::OrdinalIgnoreCase) }) })
    $deletable = @($folders | Where-Object { Test-Ours $_ })
    $chosen = @($folders | Where-Object { -not (Test-Ours $_) })
    if (-not $folders) { Write-Host "No posts or settings found."; return }
    if ($chosen) {
        Write-Host "Kept folders you chose yourself (delete them yourself if you want):"
        $chosen | ForEach-Object { Write-Host "  $_" }
    }
    if (-not $deletable) { return }

    $answer = "keep"
    if ($choice -ne "keep" -and $Interactive) {
        Write-Host ""
        Write-Host "Also delete your shorts-studio data? Your posts, settings, brand profiles, characters and"
        Write-Host "spend ledger (its history is what your spending caps count) are in:"
        foreach ($folder in $deletable) {
            $mine = @(Join-Path $folder "mine"; Join-Path $folder "posts\mine") | Where-Object { Test-Path $_ } | Select-Object -First 1
            $count = if ($mine) { @(Get-ChildItem $mine -Directory).Count } else { 0 }
            $bytes = (Get-ChildItem $folder -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
            $noun = if ($count -eq 1) { "post" } else { "posts" }
            Write-Host ("  {0}   {1} {2}, {3:N1} MB" -f $folder, $count, $noun, ($bytes / 1MB))
        }
        Write-Host "They go to the Recycle Bin, where you can still get them back."
        if ($choice -eq "purge") {
            if ((Read-Host "Type delete to confirm") -eq "delete") { $answer = "delete" }
        } elseif ((Read-Host "Delete them? [y/N]") -match "^(y|yes)$") {
            $answer = "delete"
        }
    }
    if ($answer -eq "delete") {
        Add-Type -AssemblyName Microsoft.VisualBasic
        foreach ($folder in $deletable) {
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($folder, "OnlyErrorDialogs", "SendToRecycleBin")
            Write-Host "Moved $folder to the Recycle Bin"
        }
    } else {
        Write-Host "Kept your posts and settings in:"
        $deletable | ForEach-Object { Write-Host "  $_" }
        Write-Host "To delete them later, run this again in your own terminal and answer yes."
    }
    $global:LASTEXITCODE = 0
}
