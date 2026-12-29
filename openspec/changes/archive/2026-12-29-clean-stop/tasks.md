# Tasks

- [x] 1.1 Write a batch and its event as one part that a stop can't interrupt, and put the posts back when the event fails; verify `apply.test.ts`
- [x] 1.2 Run the page in a scope the program closes as it ends; verify `main.test.ts` with a real process: SIGTERM while a batch is recorded, and an MCP client that closes
- [x] 1.3 Update `docs/architecture.md` and `changelog/clean-stop.md`; verify `pnpm check-links`
- [x] 1.4 Review the diff for Effect v4 idiom against the installed source, and use the change with the verify skill
- [x] 1.5 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`
