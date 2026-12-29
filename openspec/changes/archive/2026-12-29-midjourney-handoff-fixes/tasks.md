# Tasks

Each fix starts from a test that fails without it.

## 1. Domain

- [x] 1.1 `downloadNameOf` needs a display name and a prompt; verify `midjourney.test.ts` for a bare UUID, one word and a UUID, and the names that read today
- [x] 1.2 `lines` and `earlier` in `BeatToMatch`, the longest prompt wins; verify tests for a prompt shortened by a sentence, a changed style, another beat's longer earlier prompt, a prompt moved between beats of a styled world, a sibling of a download placed by hand, and a name that runs past a shortened line
- [x] 1.3 `look` and `pictures` in `ExportedBeat`, and the exported look of a download; verify an older record still decodes and a picture name with a path doesn't
- [x] 1.4 Refuse a WebP cut inside its last chunk; verify `image-bytes.test.ts`, one without its padding byte included
- [x] 1.5 Read `DigImageGUID` from XMP; verify a fixture with the shape of a V9 download seen on 2026-12-28, every value invented: read whole, by its XMP alone, and matched by its prompt and by its name

## 2. Import

- [x] 2.1 `knownImportsOf` by job and index, else by bytes; verify tests for two renamed images of one job, the same renamed file twice, and a renamed file on another post
- [x] 2.2 Ask it before stale, ambiguous and near-miss; verify tests for a prompt edited after the import, a near-miss placed by hand, one file given without a beat, and another post's old download beside a ZIP, which still says to unzip
- [x] 2.3 `Creation Time` as a date and `newestFirst` as an `Order`; verify tests for RFC 1123, RFC 3339, and an unreadable date
- [x] 2.4 Record the exported look; verify a test where the post's world changed after the export
- [x] 2.5 `nextAfterImport` on every way out; verify tests for a paid image waiting with and without beats left, an unapproved script, a clip request, and a near-miss placed by hand. Run each fetch step the import gives, and check it pays for nothing: a beat that continues, a prompt changed, and an import that changes the next beat's pictures included

## 3. Export, page and history

- [x] 3.1 Record the look and the copied names, and delete only those; verify a user's `photo-1.jpg` stays, their `style-1.jpg` isn't written over, a character's dropped picture goes, and a missing picture stops the export before any copy
- [x] 3.2 `export.json`'s identity in the page's snapshot; verify `changes.test.ts` names the post after an export
- [x] 3.3 `billed` in `post history`; verify its text and data

## 4. From the reviews

- [x] 4.1 The beat that has the winning prompt now gets the download; verify short and long prompts moved between beats, by the written prompt and by the name, and a sibling of a download with words added
- [x] 4.2 Trust XMP's GUID only in a file that says AI made it; verify a camera photo
- [x] 4.3 Record each copy's hash, delete replaced copies last, and put `prompts.txt` back on a failure; verify a user's file under a copied name, and an export stopped at `prompts.txt` and at `export.json`
- [x] 4.4 One image in two formats comes in once, and a file on another post still gets its command; verify both
- [x] 4.5 Read `Creation Time` in three known forms only; verify a text that ends in a number and a date with no zone
- [x] 4.6 Keep an imported picture when the beat before it is made; verify the fetch after an import is free, the beat before isn't made for it, and a reroll still makes both

## 5. Together

- [x] 5.1 Say it in `docs/architecture.md` and the unreleased Midjourney entry of `CHANGELOG.md`; verify `pnpm check-links`
- [x] 5.2 Review the diff for Effect v4 idiom against the installed source
- [x] 5.3 Walk the CLI, MCP, page and attempts flows with the verify skill, an import with a paid image waiting included; verify `scripts/check-verification.ts` passes
- [x] 5.4 Run `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links` and `openspec validate --all --strict`; verify all pass
