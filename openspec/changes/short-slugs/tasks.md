# Tasks

## 1. Names

- [x] 1.1 Add `packages/usecases/src/post-names.ts` (`fullNames`, `withPostNames`) with the match shared with `notFound` in `post-store.ts`, and map it in `contexts.json`; verify `post-names.test.ts` covers exact, an exact folder with no post, one, several, archived, unreadable, none, dated, lists, `saved/x`, and `post_fork`'s `from`, and `pnpm check` passes
- [x] 1.2 Refuse the strict group (confirmed paid runs, destructive, decisions) with the full command; verify tests for each kind, that a dry run and transcription pass, and that every CLI-only command with a required `post` counts as a decision
- [x] 1.3 Wrap the registry and `review serve`; verify a short name draws a brand's post in that brand, takes the post's own locks and adds to its own spending
- [x] 1.4 Make `review wait --post` read the post first, so one that isn't there or can't be read fails; verify its test

- [x] 1.5 Refuse a short name when the run would replace what the post holds, or publish (`needsFullSlug`); verify a test per command on a post that has it and one that doesn't, the older post kept after a create that failed, and that partial edits still run
- [x] 1.6 Give the whole command, with full slugs, when a paid run needs confirming; verify tests that run the error's command for one post and several, and over MCP

## 2. What the output says

- [x] 2.1 CLI: resolve before picking posts, print the stderr line, add `post` to the one-post object; verify `cli.test.ts` for one post, a batch, a post named twice, `--json` with one object on stdout, a failure, an unknown name in a batch, a strict batch that runs nothing, and a run without `--yes` that costs nothing
- [x] 2.2 MCP: resolve in the handler and add the text line; verify `mcp.test.ts` for a short name, a full slug, an error, a fork named like its source, and a run without `yes` that costs nothing
- [x] 2.3 `post create` and `post fork` say the date went in front; verify tests for a new name, a reused one, an undated folder with that name and a dated one

## 3. A reel's link

- [x] 3.1 Add the note to the first step of a post with no audio; verify its test and that the step's tool stays `source_import`
- [x] 3.2 Document `source download --url … --post …` in the make-shorts skill (Flow A, step 2), `docs/getting-started.md` and `docs/architecture.md`, as CLI only, for the one link the user gave, and `--origin others` by default; say in architecture.md and `source-download.ts` that only a collection's download is the user's; run `pnpm skills:sync`; verify `pnpm check-links`
- [x] 3.3 Refuse a link given as a file: `inputFile` says it's a link, and `source import` gives the `source download` command with the link, the full slug, the origin and the kind; say so in its description; verify tests in `inputs.test.ts`, `source.test.ts` and over MCP

## 4. Together

- [x] 4.1 Say in the make-shorts skill, `docs/architecture.md` (the not-found step, the `--json` object, the wrappers) and `CHANGELOG.md` which names commands take; verify `pnpm skills:sync` leaves no difference
- [x] 4.2 Review the diff against `origin/main` for Effect v4 idiom: every API checked in the installed source with file:line, the releases from 4.1.2 to the latest read, clear wins applied; verify typecheck, lint and tests pass again
- [x] 4.3 Walk issue 45's steps in the sandbox on the CLI and MCP with the verify skill; verify the `## Verification` section passes `scripts/check-verification.ts`
- [x] 4.4 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`; verify all pass
