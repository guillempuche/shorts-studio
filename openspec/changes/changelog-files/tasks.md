# Tasks

## 1. Entry files

- [x] 1.1 Parse and check the entry files and `[Unreleased]` in `scripts/check-changelog.ts`, run by `pnpm check`; verify `check-changelog.test.ts` for an unknown section, no text, no heading, a file in the wrong place and an entry already released, and `pnpm check` failing on a real one
- [x] 1.2 Describe the format in `changelog/README.md`, read the entries' links from the root, and let git see any entry's name; verify `check-links.test.ts`, `pnpm check-links` and `git check-ignore`

## 2. The release

- [x] 2.1 Publish and delete the files in `scripts/release-changelog.ts`, in place of the plugin it extends; verify `release-changelog.test.ts` for both kinds of entries, a dry run, an untracked file and nothing to publish
- [x] 2.2 Stop a release, and its dry run, when a released section has an entry its tag lacks; verify `release-changelog.test.ts`, and that it names #53's two entries on `main`'s changelog
- [x] 2.3 Update the `release` and `verify` skills and the release flow's paths, and run `pnpm skills:sync`; verify `verify-flows.test.ts`

## 3. How a change gets in

- [x] 3.1 Update `AGENTS.md`, `CONTRIBUTING.md`, `docs/worktrees.md`, the pull request template, `CHANGELOG.md`'s introduction and `.gitattributes`; verify no text still tells people to add a line under `[Unreleased]`
- [x] 3.2 Move #53's two entries from `2026.12.11-0` to `[Unreleased]`; verify each appears once, and the released sections match the tag

## 4. Together

- [x] 4.1 Walk the release flow in a scratch clone with a local origin: two releases the same day, one with entries of both kinds, a refused push, a dry run, and an entry in a released section; verify the notes `release.yml` cuts out of each
- [x] 4.2 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`; verify all pass
