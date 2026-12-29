# Tasks

## 1. The rule

- [x] 1.1 Add the `offer` line to `HistoryLine`, and `lastOffers`; make `offersOf` filter it. Verify `attempts.test.ts`: shown again, merged out of order, no `offer` line, flagged last, an earlier prompt last
- [x] 1.2 Verify `recordsBy` and `keptIds` ignore `offer` lines, and the file layer reads and writes one (`historyContract`)

## 2. Offering and picking

- [x] 2.1 Record what a real `world offer` shows, from the same read it returns; verify `world-offer.test.ts` for a dry run too
- [x] 2.2 Pick by `lastOffers`, and say when the look was flagged; verify the five scenarios of the first two requirements
- [x] 2.3 List looks on the page by the same rule; verify the page, `post show` and the pick agree
- [x] 2.4 Verify reports by model and world count a picked look once, as kept, and that its file survives archiving after the opening is made again

- [x] 2.5 Keep a look waiting for a pick out of the page's attempts, the board and `attempt pick`; verify a picture tried first, then offered, is listed once
- [x] 2.6 Refuse a pick when a newer look was offered while the terminal asked, or when the file is gone; verify nothing is saved
- [x] 2.7 End a real offer with the user's pick step, also when the opening has an image; verify over MCP
- [x] 2.8 Make the refusals lead somewhere: another model or other worlds when flagged, "another prompt" when stale
- [x] 2.9 Say what a pick undoes, and that a second one needs the terminal, in the dry run's step and the pick's; verify with an approved post, one with no world, and one with nothing to undo
- [x] 2.10 Name this run's looks first in the pick step, follow it with `post show` when the approval may go, and mark the looks on offer in `post history`; verify over MCP
- [x] 2.11 Show the look's model and picture when the terminal asks, and say in `attempt pick`'s refusal that a look sets the whole video's
- [x] 2.12 Count the pictures that carry on from the opening among those a pick draws again; verify against what `image generate` plans after the pick

## 3. Together

- [x] 3.1 Update `docs/architecture.md` and `changelog/pick-shown-looks.md`; verify `pnpm check-links`
- [x] 3.2 Review the diff for Effect idiom against the installed source, and for readability
- [x] 3.3 Walk both cases over MCP and the CLI in the sandbox with the `verify` skill
- [x] 3.4 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`
