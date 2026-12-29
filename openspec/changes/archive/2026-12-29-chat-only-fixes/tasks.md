# Tasks

## 1. Commands and paths

- [x] 1.1 Put the program's name in `userStep` and add `typed()` for texts; verify `steps.test.ts`, and a test over the refusals that every user's command starts with `shorts-studio`
- [x] 1.2 Use `typed()` in every fix and page text that gives the user a command; verify the tests that run a refusal for each
- [x] 1.3 Read `~` and `~/…` from the home folder in `inputFile`, `image import --from` and `post report --out`; verify `inputs.test.ts`

- [x] 1.4 Leave to the agent what it has a tool for, after asking: archiving, dropping a carousel, shorter music, recording a trimmed video; verify `expectValidStep` refuses a user's command that has a tool, and `post.test.ts` and `lifecycle.test.ts` that a carousel in progress leaves the archive step after a rejection
- [x] 1.5 Write the user's commands whole in the published skills; verify `mcp.test.ts` finds none without the name

## 2. What agents see

- [x] 2.1 Return `world_sample`'s and `world_offer`'s pictures, small, over MCP, and name each offer's file; verify over MCP for both, a broken picture, and that the original file is unchanged
- [x] 2.2 List a voice's gender in `voice search`; verify `elevenlabs.test.ts` with and without one
- [x] 2.3 Name the storyteller skill and the tools that run without `yes` in the server's instructions; verify `mcp.test.ts` compares them with the operations

- [x] 2.4 Label each look, share one size and one budget among a result's looks, and name those left out; verify `mcp.test.ts` for a failed copy, too many looks and the order
- [x] 2.5 Return kept samples from `world sample`, and offer that before a reroll; verify `world-sample.test.ts`, a run after a failure too

- [x] 2.6 Return one sample per scene, matched by its own seed, plan again one whose file is gone, and say after a failure what's kept; verify `world-sample.test.ts`
- [x] 2.7 Never leave out one world's scenes or one offer's looks for their size; verify `mcp.test.ts` with looks over the limit at 384 px
- [x] 2.8 Say a look was flagged, and lead a drawn offer's dry run to the run that shows it; verify `world-offer.test.ts`

## 3. Together

- [x] 3.1 Update `docs/architecture.md` and `CHANGELOG.md`; verify `pnpm check-links`
- [x] 3.2 Review the diff against `origin/main` for Effect v4 idiom, every API checked in the installed source; verify typecheck, lint and tests pass again
- [x] 3.3 Walk the fixes in the sandbox on the CLI and MCP with the verify skill; verify the `## Verification` section passes `scripts/check-verification.ts`
- [x] 3.4 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`; verify all pass
