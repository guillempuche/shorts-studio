# Tasks

## 1. Numbers

- [ ] 1.1 `published[].stats` in the Post schema, by day; `pnpm schemas`; verify an older `post.json` still decodes
- [ ] 1.2 `post stats` under the post's lock, refusing a platform not published; verify operation tests on CLI and MCP (parity test)

## 2. Report and notes

- [ ] 2.1 `ReportRow` gains the latest numbers per platform, length, beats and image models; Markdown, CSV and JSON carry them; verify `post-report.test.ts` cases for each format
- [ ] 2.2 `post report --sort <metric>`, posts without the number last; verify a test over fake posts, one with no numbers
- [ ] 2.3 `note export` writes the latest numbers; verify a notes test
- [ ] 2.4 Mention `post stats` in the make-shorts skill's posting-day steps and `docs/architecture.md`; `pnpm skills:sync`; verify `pnpm check-links`
