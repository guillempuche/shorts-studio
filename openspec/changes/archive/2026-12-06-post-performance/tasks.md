# Tasks

## 1. Numbers

- [x] 1.1 `published[].stats` in the Post schema, by day; `pnpm schemas`; verify an older `post.json` still decodes
- [x] 1.2 `post stats` under the post's lock, refusing a platform not published, working on archived posts; `post publish` keeps the first time and readings; a `post_stats` next step at `posted`; verify operation tests on CLI and MCP (parity test, loop test)

## 2. Report and notes

- [x] 2.1 `ReportRow` gains the latest numbers per platform, length, beats and image models; Markdown, CSV and JSON carry them; verify `post-report.test.ts` cases for each format
- [x] 2.2 `post report --sort <metric>`, `--platform`, `--published`, posts without the number last, archived included when sorting; verify a test over fake posts, one with no numbers
- [x] 2.3 `note export` writes the latest numbers; verify a notes test
- [x] 2.4 Mention `post stats` in the make-shorts skill's posting-day steps and `docs/architecture.md`; `pnpm skills:sync`; verify `pnpm check-links`
