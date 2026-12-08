# Tasks

## 1. Help

- [x] 1.1 Add the `START HERE` lines as one constant in `apps/cli/src/cli.ts`, and draw them after the root's help in both presenters; verify `bin/shorts-studio`, `--help` and `--help --json` end with it, and `post --help` and `--json` don't change
- [x] 1.2 Test bare, `--help`, `--help --json`, `post --help`, `doctor --help` and bare `--json` in `apps/cli/src/cli.test.ts`; verify they fail before 1.1 and pass after
- [x] 1.3 Add a line to `CHANGELOG.md` under `[Unreleased]`; verify `pnpm check-links`
