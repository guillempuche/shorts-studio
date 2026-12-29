# Tasks

## 1. Modes and plain words

- [x] 1.1 Add the `Mode` literal and optional `mode` to `config.json` and `post.json` schemas (missing reads as `creator`), with `config check` and `doctor` naming the three on a bad value; verify with domain and config tests and `pnpm schemas`
- [x] 1.2 Record the mode at `post create` (`--mode`, else the person's) and report it in `post show` and its `--json`; verify with post tests covering "Playing for a day" and "The person changes mode later"
- [x] 1.3 Add `packages/domain/src/plain-words.ts` for every moment, motion and continuity, and use it for human-readable text in `post show` on storyteller posts and for a `words` field in `post show --json` and `beat plan --json`; verify `--json` keeps the CLI's own values in a test
- [x] 1.4 Make `nextStepsOf` (`operations/post.ts`) suggest by mode, spending steps as dry runs: storyteller with no look picked → `world offer` (even with the brand's world; not for a fork or an opening that has an image), storyteller with an approved draft → `post finalize --file` the draft, explorer with images and no tries → `image generate --try`; verify the storyteller fork and each scenario in "The next step SHALL follow the post's mode"
- [x] 1.5 Add a test that runs each gated command (unapproved `image generate`, a run over a cap, a spend without `--yes`, `world pick` from an agent's shell) once per mode and expects identical results
- [x] 1.6 Document choosing a mode in `docs/getting-started.md`; verify with `pnpm check-links`

## 2. Continuity between beats

- [x] 2.1 Add `continues` to `Beat` and `beat set` (refused on beat 0), and `approvedContinues` to the approved script, absent when no beat continues; verify old approvals still hold in a test
- [x] 2.2 Add the previous beat's current image to a continuing beat's references after characters' and the world's, at all seven places that judge fit, and leave it out with a warning when the model takes none, the limit or the size limit is full, the earlier beat shows a clip the user imported, its image was imported, or it is out of date itself, and without a warning when the two beats are in different worlds; record a model-side step-aside with the image so fit still ignores the model; replace the "Reference pictures SHALL be part of what the user approves" rule as the delta does; verify with image tests for each case
- [x] 2.3 Expand a run's beats with their continuing beats (and an out-of-date earlier beat a continuing one needs), count, price and name them in `--dry-run`, send chains one beat at a time re-planning each, stop with `needs-confirmation` before paying for a beat the dry run didn't count, and skip and name later beats when one fails; verify with the "Naming only the first beat", "Rerolling the start of a chain", "The earlier beat fails" and "The earlier beat is out of date" scenarios against a fake image port
- [x] 2.4 Fetch a saved request for a chained beat whose earlier image changed as an attempt and make the beat again, and resume it when it hasn't; verify with an interrupted-run test
- [x] 2.5 Turn continuity on for every beat after the first when `beat plan` plans a storyteller post; verify with a beat-plan test per mode
- [x] 2.6 Explain continuity, and its cost on rerolls, in the `make-shorts` and `story-direction` skills; run `pnpm skills:sync`

## 3. Forks

- [x] 3.1 Add the `post fork` operation in `packages/usecases/src/operations/post-fork.ts` and its `index.ts`, copying the audio, transcript, script, beats, brand and mode, pinning each beat's seed to the source's, and recording `forkedFrom`; verify the parity test lists it on CLI and MCP
- [x] 3.2 Copy each source beat's current image and clip (AI clips as 0-cost attempts from the source) and every caption fix and break, leave the voice-over's and music's earlier attempts behind, and make sure no decision, draft, review, carousel, cover, copy, publish record or stat is carried; verify "Same story, same look", "Forking an approved post", "A post with footage and fixed captions" and "A voiced post"
- [x] 3.3 Add `--world` (set the post's world, clear each beat's) and refuse an unknown world (`usage`), a taken slug (`conflict`) or a source with a request still at a provider; verify with fork tests, including an archived source and that the fork's script isn't approved
- [x] 3.4 Leave fork copies out of `attempt report` and `post report`; verify "A kept image forked twice"

## 4. Offering and picking a look

- [x] 4.1 Add `world offer` (2–3 worlds, beat 0, no approval needed, dry run, caps, resumable, skips repeats), sending each world's own pictures and never a character's, recording each image as a beat-0 attempt tagged with its world and as offered, resumed by `world offer` after an interruption, never listed or picked as beat 0's attempts; verify against a fake image port and the ledger (including "The opening names a person"), and that the parity test lists `world_offer`
- [x] 4.2 Add `world pick` as a CLI-only decision that sets the post's world, makes the offer beat 0's picked image and records that a look was picked, refused off a terminal or with an agent's marker, and absent from `tools/list`; verify with CLI and MCP tests
- [x] 4.3 Reuse the picked offer as beat 0's image once the script is approved, and make beat 0 again when it names a character; verify both scenarios of "An offer SHALL become an attempt of the opening beat"

## 5. The board on the review page

- [x] 5.1 Extend review-page-layout's board: add each beat's moment, motion, world, reference pictures, continuity and attempts (current marked) as rows of its tile, updating live; verify with review-page tests and a screenshot in the sandbox
- [x] 5.2 Use plain words and hide model, seed and cost on storyteller posts, and show them otherwise; verify "The same beat in two modes"
- [x] 5.3 List a post with offers and no look picked once in the inbox, as waiting for a look and not as beat 0's attempts, show the offers side by side with world and cost, and record a pick only with a passkey signature, refusing it beside an approval or another pick on beat 0 in one batch; verify "Offers in the inbox", "Picking a look" and "Picking without a signature"
- [x] 5.4 Reload only the posts that changed: add `GET api/posts/:slug`, keep the page's posts by slug, read all on (re)connect, and keep unsigned choices across a browser reload; verify both scenarios of "The page SHALL reload only the posts that changed" with route and page-model tests and the browser's network list

## 6. The storyteller skill

- [x] 6.1 Write `.agents/skills/storyteller/SKILL.md`: offering looks, the reactions-to-settings table, saying chain costs before `--yes`, speaking `post show --json`'s `words` and never the CLI's words to the user; publish it over MCP like `make-shorts`, run `pnpm skills:sync`, and verify the MCP resource lists it
- [x] 6.2 Make `make-shorts` read the post's mode and hand storyteller posts to the new skill; run `pnpm skills:sync`

## 7. Integration

- [x] 7.1 Walk a storyteller post end to end in the sandbox with the `verify` skill (create, offer, pick on the page, approve, generate a chain, fork in another world, board) and write the PR's `## Verification`
- [x] 7.2 Run `pnpm check && pnpm check-types && pnpm test && pnpm check-links` and `openspec validate --all --strict`

## Workflow follow-up

- Built on `main` with signed-review and review-page-layout merged; archive this change only after both are archived (the proposal's `Builds on`).
- Archive the change once it ships, then add Creator's A/B variations and Explorer's sketches as their own changes.
