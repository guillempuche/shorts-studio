# Tasks

## 1. Tools

- [x] 1.1 `tools.ffmpeg` and `tools.ffprobe` in `Config`; verify `pnpm schemas` and that `SHORTS_TOOLS_FFMPEG` is read
- [x] 1.2 The tool map wraps `run` and `startPiped`; ffprobe and ffplay beside a named ffmpeg; verify unit tests of the map
- [x] 1.3 `host` (platform, in a clone, PATH) in the provider context; the binary marks itself; verify unit tests and a compiled binary in verify

## 2. Doctor rows

- [x] 2.1 ffmpeg, ffprobe, zscale, aubio and yt-dlp fixes per OS, `nix develop` only in a clone; verify unit tests per OS
- [x] 2.2 No libass is a warning under Takumi; verify unit tests
- [x] 2.3 Tool rows name the path and where it came from, or the PATH searched; verify unit tests
- [x] 2.4 `ass fonts` fixes say what to do; verify unit tests
- [x] 2.5 Synced posts or data folders warn; verify unit tests
- [x] 2.6 Key fixes per shell; verify unit tests

## 3. Keys on Windows

- [x] 3.1 Keys from Windows Credential Manager when the variable is unset; verify unit tests of the script and parsing (a Windows run is the Windows lane's)

## 4. Docs

- [x] 4.1 `docs/getting-started.md` (FFmpeg per OS, keys per shell, yt-dlp, synced folders, an MCP config with an absolute path and `env`) and `CHANGELOG.md`; verify `pnpm check-links`
