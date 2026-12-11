# Tasks

Tests sit next to the module they test and follow the test-bdd skill: in-memory fakes at the boundary, GIVEN/WHEN/THEN.

## 1. Worlds as files

- [x] 1.1 Add the strict `World` schema in `packages/domain` (name, style, avoid, model, test scenes) and `defaultWorld` on the brand; verify schema tests accept a full world and refuse an unknown key, 4 scenes and a bad name
- [x] 1.2 Add a `Worlds` port and its file layer beside `Brands` (`worlds/<name>.json`, `worlds/<name>/` pictures kept like characters' pictures); verify contract tests for read, list, missing world with closest-name suggestion
- [x] 1.3 Add `world check` and the `doctor` check naming each broken world, an unknown model, and a brand `defaultWorld` with no file; verify `doctor` lists a hand-edited world with a typo, and `schema show --name world` prints the schema
- [x] 1.4 Record the post's world (`post create --world`, else the brand's default) and a beat's world (`beat set` `world`, `""` clears), refusing unknown names before saving; verify tests for the choice, a later default change and the deleted-world stop

## 2. Making and sampling worlds

- [x] 2.1 `world add` (flags mirror the file, `--refs`, `--from-example`), `world list`, `world show`, on CLI and MCP; verify the parity test lists the `world_*` tools and a CLI and MCP call make the same file
- [x] 2.2 `world from --post --beat --name [--model]` from the beat's current attempt; verify the picture is kept only for a model that takes references
- [x] 2.3 `world import --file` for a Markdown table; verify a good table makes every world and a bad row saves none and names the row
- [x] 2.4 `world sample` through the ledger and every cap under `worlds/<name>`, with `--dry-run`, a pending file, skips and a per-world lock; verify the dry run of two worlds with two scenes estimates 4 images and spends nothing, and an interrupted run fetches instead of buying
- [x] 2.5 Ship 3 neutral examples with the CLI, and document worlds in `docs/getting-started.md`; verify `pnpm check-links` passes and `world add --from-example` copies one

## 3. Worlds in image requests

- [x] 3.1 Build prompts as beat prompt, world style, brand suffix, avoid list; add `negativePrompt` to the models list and send the avoid list there when declared; verify a flux-schnell request folds "no …" in and a model with the field gets it separately
- [x] 3.2 Decide "current" by prompt, seed and pictures in `image generate`'s plan, resume and tries, as `post show` does; verify a new brand style, model or world style makes nothing on a plain run and a saved request is fetched after a world edit
- [x] 3.3 Use the world's preferred model unless `--model` is given, pricing each beat at its own model; verify the mixed-model dry run
- [x] 3.4 Approve each beat's world and its world's pictures with the script; verify a picture added after approval and a beat moved to another world both need approval, and a model without references fails before reserving
- [x] 3.5 Record world, style, avoid list and picture hashes on each attempt; make `post show` name beats made with older world text or another model and offer the reroll dry run; verify editing a style keeps images current and the approval
- [x] 3.6 Update the make-shorts and story-direction skills (choosing worlds, beat worlds, avoid lists) and run `pnpm skills:sync`; verify `node scripts/skills-sync.ts --check` passes

## 4. Comparing worlds

- [x] 4.1 `image generate --try --world a,b`; verify one attempt per world beside the current image, which stays, and a world with unapproved pictures is refused
- [x] 4.2 `attempt report --by world` and `post report --world`; verify counts of kept attempts per world and the filtered rows

## 5. Integration

- [ ] 5.1 Run the verify skill in the sandbox: add worlds, sample two with `--dry-run` and against the fake, create a post in a world, move a beat, generate against the fake, edit a world and see nothing re-bought, try two worlds; verify the PR's `## Verification` section records it
- [x] 5.2 Run every gate: `pnpm schemas`, `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links`, `openspec validate --all --strict`

## Workflow follow-up

- Archive the change after review, then check `openspec/specs/` holds the merged requirements.
- Next: `world-draft-looks` and `signed-review`, both building on this change.
