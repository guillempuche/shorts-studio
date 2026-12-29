# Midjourney's downloads land where they should

Builds on: nothing

## Why

Two reviews of the Midjourney handoff found mistakes that send the user the wrong way, record the wrong thing or delete their file. Each was reproduced with a failing test on `907e17b62`:

- After an import, the next step sends a beat whose paid image waits to be fetched to Midjourney, and offers an export that an unapproved script refuses.
- A download made from a beat's old, longer prompt is imported as current.
- A photo named with only a UUID is recorded as made by AI in Midjourney.
- A renamed download that says its job only in its XMP isn't known as Midjourney's: the reader looks for another spelling of the id.
- A second renamed image of the same job is skipped as already imported.
- The newest of a beat's downloads is chosen by comparing dates as text.
- `image export` deletes a user's own `photo-1.jpg` from a beat's folder.
- An import records today's world and style, not the ones the line was exported with.
- An imported file is called stale once its beat's prompt changes.
- A cut-off WebP is accepted.
- An open review page doesn't show the copy buttons after an export.
- `post history` says "cost unknown" for images billed by the user's own plan.
- `image generate` pays to replace a picture the user imported when the beat before it is made or fetched.

## What Changes

- After an import on an exported post, the next step fetches images already paid for, on their own, then names the beats left for Midjourney. A fetch that may also pay for a new image is a dry run, and refusals that name a fetch say so too. An unapproved script, or an AI clip being made, gives the post's own next step.
- A written prompt is matched to the longest text it starts with, among current and earlier prompts, so a shortened prompt's old downloads are stale, and the beat that has the winning prompt now gets the download.
- A name counts as Midjourney's only with a display name and a prompt before the job id.
- XMP's `DigImageGUID` is read as the job id in a file that says AI made it.
- Duplicates are known by the job and image index when both are known, else by the file's bytes, and are looked for before a file is called stale, ambiguous or a near-miss.
- `Creation Time` is read as a date in three known forms; any other counts as missing.
- `export.json` records each beat's look and the pictures copied for it. The import records that look, and the next export removes only those pictures, while they are still its copies. An export that fails leaves the last one whole.
- `image generate` keeps an imported picture when the beat before it is made, unless the beat is rerolled.
- A WebP shorter than its header says is refused as cut off.
- The review page reloads a post when it is exported.
- `post history` says "billed by your own plan" and gives `billed` in its data.

## Out of scope

- A name match that starts in the middle of another post's prompt. It needs 12 letters or more to coincide, and the result names each file's beat.
- Cut-off JPEGs: Midjourney saves none, and telling one means reading the whole file.
- A user's file named like a download, such as `my_photo_<uuid>.jpg`: nothing in it says otherwise.
- Any automation of Midjourney.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `midjourney-handoff`: the next step after an import, what the export records and removes, matching, stale files, duplicates, what counts as Midjourney's, what `post history` says of its cost, the newest download, and the open review page.
- `media-pipeline`: a cut-off WebP, and an imported image on a beat that continues from another.

## Impact

- `packages/domain/src/images/midjourney.ts` and `image-bytes.ts`, `packages/domain/src/continuity.ts`
- `packages/usecases/src/operations/image-import.ts`, `image-import-folder.ts`, `image-export.ts`, `image-requests.ts`, `image.ts` and `post-history.ts`; `packages/usecases/src/image-look.ts`; `packages/usecases/src/images/freshness.ts`; `packages/usecases/src/review-page/changes.ts`
- `docs/architecture.md`, `CHANGELOG.md`
- `export.json` gains optional keys. One written before still reads: its import records today's look, and its leftover pictures stay.
