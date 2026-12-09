Install or upgrade with one command, which picks the right build and checks it:

- macOS (Apple Silicon) and Linux: `curl -fsSL https://raw.githubusercontent.com/guillempuche/shorts-studio/main/install.sh | sh`
- Windows (PowerShell): `irm https://raw.githubusercontent.com/guillempuche/shorts-studio/main/install.ps1 | iex`

A macOS binary downloaded from this page in a browser is quarantined, and macOS refuses to open it: use install.sh instead. Every file below has a build attestation: `gh attestation verify <file> -R guillempuche/shorts-studio`.
