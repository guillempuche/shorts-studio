# Tasks

Tests sit next to the module they test and follow the test-bdd skill: in-memory fakes at the boundary, GIVEN/WHEN/THEN.

## 1. Worlds as files

- [ ] 1.1 Add the `World` schema in `packages/domain` (name, style, avoid, model, references, motion speed, grade, grain, glow, cut, test scenes) and `defaultWorld` on the brand; verify schema tests accept a full world and refuse a bad grade, 5 references and a bad name
- [ ] 1.2 Add a `Worlds` port and its file layer beside `Brands` (`worlds/<name>.json`, `worlds/<name>/` pictures kept like characters' pictures); verify contract tests for read, list, missing world with closest-name suggestion
- [ ] 1.3 Add `world check` and the `doctor` check naming each broken world; verify `doctor` lists a hand-edited world with a typo, and `schema show --name world` prints the schema
- [ ] 1.4 Record the post's world (`post create --world`) and a beat's world (`beat set` `world`), refusing unknown names before saving; verify tests for the three-level choice and the deleted-world stop

## 2. Making and sampling worlds

- [ ] 2.1 `world add` (flags mirror the file, `--from-example`), `world list`, `world show`, on CLI and MCP; verify the parity test lists the `world_*` tools and a CLI and MCP call make the same file
- [ ] 2.2 `world from --post --beat --name` from the beat's current attempt; verify the new world holds the attempt's style, model and picture
- [ ] 2.3 `world import --file` for a Markdown table; verify a good table makes every world and a bad row saves none and names the row
- [ ] 2.4 `world sample` through the ledger and caps, with `--dry-run`, images under `worlds/<name>/samples/`; verify the dry run of two worlds with two scenes estimates 4 images and spends nothing
- [ ] 2.5 Ship 2–3 neutral examples in `examples/worlds/`, and document worlds in `docs/getting-started.md`; verify `pnpm check-links` passes and `world add --from-example` copies one

## 3. Worlds in image requests

- [ ] 3.1 Build prompts as beat prompt, world style, brand suffix, avoid list; add `negativePrompt` to the models list and send the avoid list there when declared; verify a flux-schnell request folds "no …" in and a model with the field gets it separately
- [ ] 3.2 Use the world's preferred model unless `--model` is given, pricing each beat at its own model; verify the mixed-model dry run
- [ ] 3.3 Send world reference pictures like characters' pictures, joining the approval; verify a picture added after approval stops the run with `needs-approval`, and a model without references fails before reserving
- [ ] 3.4 Record world, style, avoid list and reference hashes on each attempt; keep world text out of the image freshness hash; make `post show` name beats made with older world text and offer the reroll dry run; verify editing a style keeps images current and the approval
- [ ] 3.5 Update the make-shorts and story-direction skills (choosing worlds, beat worlds, avoid lists) and run `pnpm skills:sync`; verify `node scripts/skills-sync.ts --check` passes

## 4. Worlds in the draft

- [ ] 4.1 Apply motion speed per beat before the edge clamp; verify a `setup` beat at 0.5 moves half as fast and never leaves its image
- [ ] 4.2 Add grades, grain and glow from ffmpeg's own filters, joining the look half of the draft hash; verify a grade change makes the draft out of date and not the images, and drafts without hints keep identical frames
- [ ] 4.3 Add `crossfade` and `dip-white` cuts as 0.3 s overlaps from the outgoing beat; verify beat start frames don't move and the render-memory suite passes with every beat crossfading
- [ ] 4.4 Map grades and cuts in `capcut export`, listing the rest in `capcut/README.txt`; verify an unmatched grade is named in the README

## 5. Comparing worlds

- [ ] 5.1 `image generate --try --world a,b`; verify one attempt per world beside the current image, which stays
- [ ] 5.2 `attempt report --by world` and `post report --world`; verify counts of kept attempts per world and the filtered rows

## 6. The review page serves an inbox

- [ ] 6.1 Rename `post watch` to `review serve` (alias kept, printing the new name), allowed from an agent's shell and over MCP, opened at `http://localhost:<port>` while bound to 127.0.0.1; verify the `Host` and token tests still refuse other sites, and `--json` returns the address
- [ ] 6.2 Build the inbox of waiting scripts, drafts, attempts and carousels across the served posts; verify a day with one script and one draft lists exactly those
- [ ] 6.3 Show scripts with prompts, worlds and reference pictures, and attempts side by side for multi-select; verify with the page's own tests and a screenshot check in the verify skill

## 7. Passkeys and signed decisions

- [ ] 7.1 Add the WebAuthn server library and `review/passkeys.json` (public keys only); verify `pnpm install` and the licence check pass
- [ ] 7.2 `review passkey add|list|remove`, with `add` refusing without a terminal or with an agent marker and minting a 5-minute one-time enrolment code; verify an agent shell can't enrol and an expired code enrols nothing
- [ ] 7.3 Nonce plus batch-hash challenges, one-time and 5 minutes, with user verification required; verify a replayed, altered, expired or unenrolled assertion records nothing
- [ ] 7.4 Route page decisions through the same operations as `script approve`, `post review`, `attempt pick|reject` and `carousel review`, recording `source: "page"` and the passkey id; verify each decision from the page equals its terminal result, and MCP lists no decision tool
- [ ] 7.5 Refuse stale batches whole, by post and draft version, under each post's lock; verify a render during review refuses the batch and keeps the user's choices
- [ ] 7.6 Show the terminal command when the page can't sign; change the `needs-approval` fix text to name both routes; update `openspec/config.yaml`'s context line; verify the fallback test and the fix text

## 8. Edits on the page

- [ ] 8.1 Signed edits of the script, hook, beat prompts and caption words, through `script set`, `beat set` and `caption fix`; verify an edited prompt stays approved and its image goes out of date
- [ ] 8.2 Allow signed caption edits after the draft's approval; verify a terminal-less agent still can't edit an approved draft's captions

## 9. Telling the agent

- [ ] 9.1 Append applied batches to `review/events.jsonl`; `review wait` with `--post`, `--day`, `--timeout`, and `review_wait` returning `pending` over MCP; verify a submission ends a waiting command with its decisions and notes
- [ ] 9.2 Desktop notifications per OS, best effort, with a `doctor` warning when none is available; verify with a fake notifier in tests
- [ ] 9.3 Document the review flow (enrol once, the agent sends a link, one touch per batch, the terminal fallback) in `docs/getting-started.md` and the make-shorts skill; verify `pnpm check-links` and the skills sync check

## 10. Integration

- [ ] 10.1 Run the verify skill end to end in the sandbox: create a post in a world, sample two worlds, approve on the page with a test passkey, render with a grade and crossfades, review on the page, `review wait` wakes; verify the PR's `## Verification` section records it
- [ ] 10.2 Run every gate: `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links`, `openspec validate --all --strict`, `nix build .#default`

## Workflow follow-up

- Archive the change after review, then check `openspec/specs/` holds the merged requirements.
- A later change: the page on a phone over the local network (a trial of Caddy and Tailscale Serve).
