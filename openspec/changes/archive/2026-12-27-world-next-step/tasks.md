# Tasks

## 1. Next steps

- [x] 1.1 An unreadable world is a typed value in place of the hints' `unknown`, and `Freshness` lists them with their beats; verify the draft and cover freshness tests still pass, with new ones for a broken file, a deleted one, a folder that can't be opened, and a post without worlds
- [x] 1.2 `nextStepsOf` puts the world's steps before the first step that needs one; verify with a next-step test per scenario of the spec, each failing before the change where the steps change, with drafts made with and without hints in all four review states
- [x] 1.3 Plain words for a storyteller post, in `plain-words.ts`; verify with a modes test of the exact sentences
- [x] 1.4 `capcut export` on a draft that needs fixes gives the world's steps before `draft render`, and a broken world's error starts with the user's step; verify with a `capcut export` test, and a `draft render` test whose message has no doubled full stop
- [x] 1.5 `post show` on several posts, one with a broken world; verify with a CLI batch test
- [x] 1.6 Describe it in `docs/architecture.md`; verify with `pnpm check-links`

## 2. Covers and previews

- [x] 2.1 `cover render` and `draft preview --at` read only their beat's world, and `--sheet` still needs every one; verify with cover and preview tests for another beat's broken world (named in `stale`), the beat's own, and the sheet
- [x] 2.2 `post show` judges a recorded cover by its own beat's world; verify with a cover test

## 3. Changelog

- [x] 3.1 One `### Changed` in `[Unreleased]`, new things under `### Added`, and this change under `### Fixed`; verify that `[Unreleased]` has one of each heading, and that the sorted bullets are the same before and after, plus the new one

## 4. Integration

- [x] 4.1 Walk a post with a broken world and one with a deleted world on the CLI and over MCP with the verify skill, and add that walk to its `references/worlds.md`
- [x] 4.2 Review the diff's Effect code against the installed source and the releases since; verify the clear wins are applied, and the rest is in the review guide
