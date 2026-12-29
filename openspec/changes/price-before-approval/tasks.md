# Tasks

## 1. Dry runs before the approval

- [x] 1.1 Pin today's refusals of real runs in tests: images, voice and music, with and without `yes`, with a saved request, and with the approval withdrawn before the lock; verify they pass before any other change
- [x] 1.2 Mark a dry run the caller asked for in `RunMode`, from one function the CLI and MCP share; verify tests on both surfaces that an unapproved post fails with `needs-approval` without `yes` and with it, with the ledger and post.json unchanged byte for byte
- [x] 1.3 Move what `script approve` records into a function it shares with the dry run, and price an unapproved post in `image generate --dry-run`; verify `script.test.ts` passes unchanged and the total is equal before and after the approval, with characters, worlds, beats that carry on and unwritten prompts
- [x] 1.4 Do the same in `audio voice` and `audio music`, a voice changed after the approval too; verify `audio-voice.test.ts` and `audio-music.test.ts`
- [x] 1.5 Lead such a dry run to the post's own next step, after the user's step for a key, a cap or a setting; verify a test for each, with an image already paid for and not fetched, and for each row of the design's table

## 2. The price by itself

- [x] 2.1 Work out the price in a service of its own; verify it calls no provider, logs nothing, and gives a problem for an unreadable ledger, world or character and for a thrown error
- [x] 2.2 Say it with the approval step in `post show`, `script set` and `beat set`; verify each mode, and that a finished post, a missing brand and a look not picked give none
- [x] 2.3 Say in the approval step, and in the `yes` field of images, voice and music, that an early price isn't a yes; verify a test on both texts, and that `world_offer` doesn't say it
- [x] 2.4 Tell agents to say the price when they ask for the approval, in `make-shorts` and `storyteller`, then `pnpm skills:sync`; verify `mcp.test.ts`
- [x] 2.5 Update `docs/architecture.md` and `CHANGELOG.md`; verify `pnpm check-links`

## 3. Together

- [x] 3.1 Review the diff for Effect v4 idiom, every API checked in the installed source, and run `readability-improver`; verify typecheck, lint and tests pass again
- [x] 3.2 Walk it over MCP in the sandbox with the verify skill, from a new script to the price, for recorded and AI-voiced posts; verify the `## Verification` section passes `scripts/check-verification.ts`
- [x] 3.3 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`; verify all pass

## 4. After the review of the pull request

- [x] 4.1 Check the approval again before a continuing beat is planned again; verify a test that changes the prompt mid-run and sees nothing sent or reserved for it
- [x] 4.2 Put what makes the price known, or payable, before the approval; verify a test for a voice the brand doesn't have, and for a cap, a setting and a missing key, next to the dry run's
- [x] 4.3 Say the price in `post fork` and `review wait`, in words that can be said aloud, with transcription, the looks to draw and who chooses music's length; verify a test for each
- [x] 4.4 Turn a paid request in the way into the approval for images only; verify `audio music` still leads to `--under`
- [x] 4.5 Have `world offer` lead to `post show` where the approval would follow the pick; verify a test for looks just drawn, drawn already and all flagged
- [x] 4.6 Run the checks and the walks again; verify all pass
