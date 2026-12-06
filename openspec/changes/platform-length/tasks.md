# Tasks

## 1. Limits

- [x] 1.1 Platform limits in `direction.ts` with source and day checked, and the sources in `docs/research/`; check TikTok's limit on TikTok's pages before adding it; verify a domain test of the warning function at, under and over each limit
- [x] 1.2 Estimate a voice-over's length from the script's words; verify a domain test with pauses, emotion tags and a hook's speed

## 2. Warnings

- [x] 2.1 `source import`, `post show` and `draft render` carry the warning in their results and text; verify operation tests that it doesn't change exit codes
- [x] 2.2 `audio voice`, `audio music`, `attempt pick`, `script set`, `draft check` and `post finalize` carry it too, each with its fix; verify operation tests, a bed never warning and `draft check` passing
- [x] 2.3 Describe it in `docs/architecture.md` and the make-shorts skill; verify `pnpm check-links` and `pnpm skills:sync`
