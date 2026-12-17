# Tasks

## 1. What a post records

- [x] 1.1 Add `origin` to a beat's image and to attempt lines, and add `billed`, `jobId` and `index` to attempt lines, all optional. Carry them through `imageOf` and fork's copies. Run `pnpm schemas`. Verify that older histories and posts still decode.
- [x] 1.2 Count `origin: ai` images in `aiPartsOf` and in `post report`'s models. Show attempts billed by subscription as "billed by your Midjourney plan" in `attempt report`. Verify with the "Images made in Midjourney" and "Comparing models" scenarios.
- [x] 1.3 Make `world from` on a Midjourney image take its style and never its model. Verify with a world-make test.

## 2. Reading and stripping image files

- [x] 2.1 Add `packages/domain/src/images/image-bytes.ts`: walk PNG chunks, JPEG segments and WebP chunks through a `read(offset, length)` function; read the size, whether the file is animated, HEIC, the written text and the job id. Verify with test files built by a helper, and a sweep that cuts a file at every offset and never throws.
- [x] 2.2 Strip PNG text, `eXIf` and `tIME` chunks; WebP `EXIF`/`XMP ` chunks (fixing VP8X and the RIFF size); and JPEG APP1/APP13/COM segments, keeping a minimal Orientation APP1 and the colour profiles. Verify in unit tests, and in an integration test where ffmpeg decodes each stripped file and a rotated JPEG still renders upright.

## 3. The Midjourney adapter

- [x] 3.1 Add `packages/domain/src/images/midjourney.ts` with:
  - the constants;
  - the normalising and slug rules;
  - download name parsing, with the job id checked by `Schema.isUUID`;
  - the written prompt's parameters and version;
  - matching by rank (`unique`, `ambiguous`, `stale`, `none`) and the closest beat for a near-miss.

  Verify each scenario of "The import SHALL match each download to its beat" and "The import SHALL tell stale and missed downloads apart" in unit tests.
- [x] 3.2 Add `midjourneyPromptOf` beside `imageTextOf` in `image-look.ts`, sharing its helpers. Verify the scenarios of "The export SHALL give one ready-to-paste prompt per beat".

## 4. The export

- [x] 4.1 Add the `image export` operation (`--for midjourney`, `--beat`, `--missing`) in `operations/image-export.ts` and `index.ts`. It covers:
  - the approval check;
  - beats skipped, each with a reason;
  - pictures copied under short names;
  - the billing and privacy lines, and `midjourney.stealth` in config.json;
  - `prompts.txt` and `export.json`;
  - text and JSON output.

  Verify the export requirements' scenarios, and that the parity test lists `image_export`.

## 5. The import

- [x] 5.1 Check and strip every imported image:
  - refuse HEIC, animated and cut-off files;
  - warn on a ratio that isn't 9:16, and on small images;
  - make `fakePng` a valid PNG.

  Verify that the existing `image import` tests pass, plus the media-pipeline scenarios.
- [x] 5.2 Add `--from` and the Downloads default to `image import`, with the folder route in its own file. It covers:
  - which files it reads and which it counts;
  - matching and near-misses;
  - duplicates, in this post and across posts;
  - one lock and one post update through `recordAttempts`;
  - refusals per beat, the beat after, and several files for one beat;
  - the result and `next`.

  Verify the import requirements' scenarios, and the CLI `SHARED_PARAMS` test.
- [x] 5.3 Record a one-file `--file --beat` import of a Midjourney download as Midjourney's, warning on a stale written prompt. Verify with an image-import test.

## 6. The Downloads folder

- [x] 6.1 Resolve `paths.downloads` in `resolvePaths` (`SHORTS_DOWNLOADS_DIR`, Linux `user-dirs.dirs`, then `~/Downloads`), and add the variable to `NOT_SETTINGS`. Add a doctor row, give `testContext` a temporary folder, map `EPERM` to its fix, and point `dev-sandbox.sh` at `.sandbox/downloads`. Verify with `node.test.ts` and `bin/shorts-studio doctor` in a worktree.

## 7. The review page

- [x] 7.1 Add `handoff` to a board beat on posts exported for Midjourney with an approved script, and a "Copy for Midjourney" button on the board (plain words in Storyteller). Verify with view and page tests, the bundle budget, and the copy in the browser pane.

## 8. Skills and docs

- [x] 8.1 Teach the route in `make-shorts` and `storyteller`, with the rule that the agent never drives Midjourney, and put the rule in both tool descriptions. Run `pnpm skills:sync`.
- [x] 8.2 Document the route in:
  - `docs/providers.md` (terms, plans, Stealth, the $1M rule);
  - `docs/architecture.md`;
  - `docs/getting-started.md` (the Downloads folder);
  - `docs/research/image-prompting.md` (V9);
  - `CHANGELOG.md`.

  Verify with `pnpm check-links`.

## 9. Proof

- [x] 9.1 Run `pnpm check && pnpm check-types && pnpm test && pnpm check-links && openspec validate --all --strict`, and grep the new files for imports from `render` or `review`.
- [x] 9.2 Walk the export and the import with the verify skill, on sample files shaped like Midjourney's downloads, on the CLI and over MCP, and write the PR's `## Verification`.
