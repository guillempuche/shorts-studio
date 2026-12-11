# Design

## Context

Every tool is started by bare name through `ctx.run` and `ctx.startPiped`, which `makeContext` (`packages/providers/src/node.ts`) builds. Fix texts are fixed strings that name `nix develop`. The cross-platform review of 2026-12-08 measured the gaps on macOS with Homebrew's ffmpeg 9.0.2.

## Goals / Non-Goals

Goals: a binary user on macOS, Linux or Windows gets fixes they can follow; a keg-only or GUI-hidden ffmpeg can be named; Takumi users aren't blocked by libass.

Non-goals: installing anything for the user, choosing a different ffmpeg or text renderer by itself, Windows CI.

## Decisions

- **`tools.ffmpeg` and `tools.ffprobe`, under the usual variable rule.** `SHORTS_TOOLS_FFMPEG` comes from the existing `SHORTS_<PATH>` rule, so no alias needs special-casing. ffprobe and ffplay default to the ones beside a named ffmpeg, because a keg-only or downloaded ffmpeg ships them together. The map wraps `run` and `startPiped` in `makeContext`, so no caller changes.
- **Checked when used, not as a settings issue.** A settings issue refuses every paid call (`settingsRefusal`). A wrong tool path stops renders, not image generation, so the tool rows fail and name the setting, as `outbox.dir` does.
- **No automatic switch to Takumi** (decided by the user). The `renderer-text-layers` change keeps ASS as the default until Takumi passes the language tests, and Takumi wraps lines differently. Doctor blocks on a missing libass only under ASS, and the fix offers `ffmpeg-full` or `render.text: "takumi"`. A spike ran `takumi.integration.test.ts` against Homebrew's ffmpeg: every Takumi render passed.
- **No automatic use of a Homebrew keg.** When `ffmpeg-full`'s keg exists, the fix prints its literal path for `tools.ffmpeg`. Picking a different program than the user's shell would is left to the user.
- **"In a clone" is the code's own location.** It's true only when the folder three levels above the providers' source holds `flake.nix` and `apps/cli/src/main.ts`. The compiled binary sets a global that rules it out, and the Nix package copies no `flake.nix`.
- **Windows Credential Manager through PowerShell** (decided by the user). When the variable is unset, `powershell.exe -NoProfile -NonInteractive` runs a short `CredRead` P/Invoke for a generic credential whose target is the key's Keychain service name, printing only the secret. It's saved with `cmdkey /generic:<service> /user:shorts-studio /pass`, which asks for the secret so it stays out of shell history. Untested on Windows until the Windows lane runs it.
- **The key fix reads `SHELL`.** When `SHELL` is set (Git Bash on Windows too), fish gets `set -gx` and every other shell gets `export`. When it's unset on Windows, the fix gives PowerShell's `$env:` for the session and `[Environment]::SetEnvironmentVariable(…, "User")` to keep it.
- **Synced folders by path.** iCloud Drive (`~/Library/Mobile Documents`, and `~/Desktop` and `~/Documents` while Desktop & Documents sync is on), `~/Library/CloudStorage/<Service>…`, and a `Dropbox`, `OneDrive…`, `Google Drive` or `iCloudDrive` folder directly under home. Both sides are resolved with `realpath`. It's a warning: the folders still work until two machines touch them.

## Risks / Trade-offs

- Credential Manager lookups cost a PowerShell start (about half a second) per key read on Windows when the variable is unset.
- A path-based sync check can miss a sync client that mounts elsewhere. It's a warning, so a miss costs nothing new.
