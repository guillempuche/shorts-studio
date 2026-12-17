# Design

## Context

See proposal.md for why. Facts this design relies on were checked on 2026-12-13.

**Midjourney** (official pages unless marked community):
- **No automation:** Terms §1; Community Guidelines rule 4. There is no API; the only API news is an Enterprise API survey from 2025-07.
- **Version:** V9 has been the default since 2026-12-09. It takes `--ar`, `--no` and `--v` typed in the web prompt box, at the end of a prompt of up to 4,096 characters. It doesn't take `--q`, `--oref` or `::` weights.
- **References:** on the web they are uploads (Styles menu; the Edit Model, up to 4 pictures for characters), not URLs.
- **Privacy:** content is public unless the user has Stealth mode, which is Pro and Mega only. A company with more than $1M a year in revenue must be on Pro or Mega.
- **Downloads** (community):
  - The file name is `<display name>_<prompt slug>_<job uuid>_<0–3>.png`, cut at about 100 characters. The Profiles page confirms the display name is in it.
  - PNGs carry tEXt chunks: `Description` (the prompt, its parameters and `Job ID:`), `Author` and `Creation Time`.
  - "Save image as" gives a WebP with none of them.
- **Sizes:** V9 at 9:16 is about 816×1456 SD and 3264×5824 when upscaled to 4K (inferred).

**shorts-studio:**
- `image import` copies the bytes as they are and records `provider: import`, `model: none`.
- `aiPartsOf` and `post report`'s models count only generated images.
- The renderer stretches a non-9:16 image, and images are meant to be 1344×2400.
- An unknown `SHORTS_*` variable is a settings issue that blocks paid calls unless it is in `NOT_SETTINGS`.
- The worktree sandbox keeps the real `$HOME`.

## Goals / Non-Goals

**Goals:**
- A post's images made in Midjourney's web app come back onto their beats with no renaming and no beat numbers typed.
- The CLI user and the chat-only Storyteller user each have a short path.
- Midjourney images are recorded honestly: made by AI, billed outside the caps, compared with FAL in reports.
- Nothing, shorts-studio or its agent, drives Midjourney.

**Non-Goals:**
- Any automation of Midjourney.
- ZIP files, videos, several posts per run, cropping non-9:16 pictures, and `post show` choosing this route.
- Any app other than Midjourney (the adapter shape leaves room for one).

## Decisions

### 1. An export and one import, with an adapter per outside app

`image export --for midjourney` is new. `image import` grows a folder route.
- **Midjourney's own rules live in one adapter,** `packages/domain/src/images/midjourney.ts`: the parameters, how names and metadata are read, and how a file is recognised. Its prompt text is built by `midjourneyPromptOf` in `packages/usecases/src/image-look.ts`, beside `imageTextOf`, sharing its sentence and brand-style helpers.
- **Another app without an API** adds an adapter and a literal to `--for`, not new commands.
- **Pixel-level reading and stripping** is `packages/domain/src/images/image-bytes.ts`. It is pure and works over a `read(offset, length)` function, so the operation reads only headers, and tests use bytes.

_Alternative:_ `midjourney export` and `midjourney import`. That names one app in every command, and splits imports across two commands that do the same job.

### 2. The export: text, files, and what it records

- **The prompt**, in this order:
  1. the beat's prompt;
  2. each character's traits, as "<name>: <traits>";
  3. `Style: <world style>`;
  4. the brand suffix;
  5. ` --no <avoid list>`;
  6. ` --ar 9:16 --v 9`.
- **What is left out or cleaned:**
  - The "Image N shows …" role lines, since uploads on the web have no positions.
  - Newlines, `--` and `::` inside the text are removed, because Midjourney would read them as parameters.
  - A prompt over 4,096 characters is skipped, with "shorten the prompt".
- **What to attach, per beat:**
  - **Characters:** at most 4 approved pictures, taken in turn from each character in `referencesFor`'s order, for the Edit Model.
  - **The world's pictures:** for the Styles menu.
  - **A continuing beat:** "drag the picture you chose for beat N from your Midjourney page".
- **Files written to `<post>/midjourney/`:**
  - `prompts.txt`;
  - `beat-NN/` with the files to attach, under short names;
  - `export.json`, each beat's exact text and prompt and the time.
  - Only these files are written over. No lock is taken: post.json isn't written, and a later export replaces the folder.
- **Beats left out:** a beat showing a clip or with a clip request, and a beat with a paid request not yet fetched. With `--missing`, also a beat that already has an image of its own.
- **Before approval:** it refuses with `needs-approval`, as `image generate` does. Midjourney's time is the user's money too.
- **Privacy lines:** the billing line always. The "public on Midjourney" line, and a line per beat with photos to upload, unless `midjourney.stealth` is true in config.json.
- **Version:** `--v 9` is pinned, so `attempt report` rows stay honest. Other looks (raw, stylize, personalization) come from Midjourney's own settings.

### 3. Matching a download to a beat

Both sides are normalised first:
- leading `https://…` and `<…>` tokens are stripped, since attached image prompts sit there;
- the export's clean-up is applied;
- text is decomposed to NFD with the marks dropped, case is folded, and whitespace is collapsed.

Then three ranks, highest first:
1. **The whole text.** The embedded prompt, without its parameters and `Job ID:`, equals the export's text for a beat.
2. **The beat's prompt.** The embedded prompt starts with the beat's prompt, followed by its end, the export's next part, or ` --`. The longest match wins. A prompt under 30 characters needs rank 1.
3. **The file name,** only for a file without an embedded prompt. The name is `<stem>_<uuid>[_<i>]`. A `_`-boundary tail of the stem, with at least 12 letters and digits, must be a prefix of the beat prompt's slug, ignoring separators. The display name is learnt in the run from the common start of the names that carry a job id.

What happens when the match isn't clean:
- **Two beats match:** the file is ambiguous and is skipped, with `--file F --beat N`.
- **Stale:** the file matches an older text from `export.json`, or a prompt on the beat's attempts, but not the current prompt. It is reported and skipped.
- **Near-miss:** a file that looks like Midjourney's, is newer than the export and matches nothing is listed with its closest beat.

_Alternative:_ a marker token at the start of each prompt. The user chose none, since Midjourney may draw it into the picture.

### 4. The import's folder route

- **The folder:** `--from`, else the Downloads folder.
- **What is read:** the top level only. Only `.png`, `.webp`, `.jpg` and `.jpeg` names, in any case, are opened, and only their headers:
  - chunks and segments are walked with positioned reads, skipping image data;
  - so text after `IDAT`, and WebP `EXIF`/`XMP ` after the image, are still found.
- **Counted, not opened:** in-progress downloads (`.crdownload`, `.part`, `.download`); ZIPs, which give a hint; everything else.
- **Duplicates, skipped with exit 0:**
  - the hash of the stripped bytes, or the raw hash, equals one of this post's attempts;
  - the job id and index equal an attempt in any post;
  - the same file twice in one run.
- **Locking and writing:** one `withImagesLock` covers the checks, the copies and one `updatePost`, which adds every line through `recordAttempts`. While `image generate` holds the lock, the import waits 10 s, then fails with `conflict`, and nothing is copied.
- **Refusals per beat, as `image import` does:** a paid request not yet fetched, and a clip request (read from `beat.clipRequest` directly, adding no import of `render`).
- **Several files for one beat:**
  - the newest becomes current, by `Creation Time`, then `_<i>`, then file time;
  - the others are recorded beside it (`tried`);
  - a picked image, or one in a draft the user approved, is never replaced; then all the files wait for `attempt pick`.
- **The beat after:** when it continues from an imported beat and has a FAL image, the result warns that it is now out of date.
- **When it succeeds:** exit 0 when something came in, or everything was already in. Exit `usage` when nothing matched, naming the folder and the count.

### 5. One-file imports keep their contract

`--file F --beat N` still records a second attempt for the same bytes, and its output's `file` stays. A file recognised as Midjourney's is recorded as Midjourney's. A stale embedded prompt only warns, since the user named the beat. Every parameter is per-post, so the CLI keeps one post per run.

### 6. Checks and stripping on every import

- **Format, by content:** JPEG, PNG or WebP.
- **Refused:** HEIC, animated PNG or WebP, and cut-off or corrupt headers.
- **Ratio, 9:16 within 2%:**
  - a file recognised as Midjourney's is refused outside it ("make it with `--ar 9:16`");
  - any other picture is imported with a warning that it will be stretched.
- **Size:** below 1344×2400 gives one combined warning per run.
- **Stripped, with no re-encode:**
  - PNG: `tEXt`, `iTXt`, `zTXt`, `eXIf` and `tIME`;
  - WebP: `EXIF` and `XMP ` chunks, with the VP8X flags and RIFF size fixed;
  - JPEG: APP1, APP13 and COM. The EXIF Orientation tag is kept in a minimal APP1 when it isn't 1, since ffmpeg rotates JPEGs by it.
- **Kept:** colour profiles.
- **Hash:** the attempt's hash is the stripped copy's.

_Alternative:_ re-encoding through ffmpeg. That loses quality, takes seconds per image, and needs ffmpeg for an import.

### 7. What a Midjourney attempt records

- `source: imported`, so `image generate` keeps it unless the beat is rerolled;
- `provider: midjourney`;
- `model: midjourney-v<N>`, with N from `--v` or `--niji` in the embedded prompt, else 9;
- `origin: ai` (new, also on the beat's image);
- `billed: subscription` (new);
- `jobId` and `index` (new), as bare values, never a URL;
- `prompt`, the prompt it was made from, and the world, style and avoid list the export used.

There is no `usd`. How the rest reads it:
- `attempt report` shows "billed by your Midjourney plan", not $0.00;
- `aiPartsOf` and `post report`'s models count `origin: ai`;
- `world from` on a Midjourney image takes its style, never its model;
- `post fork` carries `origin`.
  The `Author` name is never kept.

### 8. The Downloads folder

`resolvePaths` resolves `paths.downloads` as follows:
- `SHORTS_DOWNLOADS_DIR` (in `NOT_SETTINGS`, like `SHORTS_DATA_DIR`);
- else, on Linux, `XDG_DOWNLOAD_DIR` from `~/.config/user-dirs.dirs`;
- else `<home>/Downloads`.

Around it:
- **Sandbox:** `scripts/dev-sandbox.sh` points it at `.sandbox/downloads`, so a worktree never reads the user's real one.
- **`doctor`:** shows it in an informational row.
- **macOS privacy:** an `EPERM` while reading it fails with the System Settings path to allow it, or `--from`.

### 9. The review page's copy button

- **When it appears:** a beat on the board gets `handoff` (its Midjourney text and the pictures to attach) once the script is approved and the post has been exported for Midjourney. Someone without an account, who never exports, never sees it.
- **What it does:** "Copy for Midjourney" writes the text with `navigator.clipboard`. The page is on 127.0.0.1, a secure context. If that fails, the text is selected for a manual copy.
- **Wording:** in Storyteller it reads "Copy the picture's description".
- **Server side:** no new route and no write.
- The field is added to the requirements in this change's own capability, since `review-decisions` is still unarchived.

### 10. Nobody drives Midjourney

The operations make no network call. The skills and both tool descriptions carry the rule: never open, fetch, upload to or drive midjourney.com with any browser, computer-use or web tool, even when asked. The user does that part.

## Risks / Trade-offs

- **[Midjourney's names and metadata are undocumented and may change.]**
  - There are three matching ranks; `--file --beat` always works; the "nothing matched" error names the folder and the count.
  - Sample files in the tests follow the community-documented shapes.
- **[A false match puts an image on the wrong beat.]**
  - The ranks, the 30- and 12-character floors, and the ambiguity refusal all guard against it.
  - The result lists each file's beat, and `attempt pick` undoes it.
- **[Stripping corrupts an unusual file.]** An integration test decodes the stripped PNG, WebP and JPEG with ffmpeg, and a truncation sweep proves the parser never throws.
- **[Reading the real Downloads folder.]**
  - Only image names are opened, and only their headers.
  - Nothing is moved or deleted.
  - The sandbox points it elsewhere.
- **[Old binaries.]** A post with the new keys is refused for writes by older binaries. This is the same as every earlier key; the changelog says to update.
- **[The bounded-contexts migration.]** The new files are in `images`, and nothing new is imported from `render` or `review`. Later Phase 1 steps move whole packages, so rebase before each push.

## Migration Plan

Nothing to migrate. The new keys are optional, and posts and histories without them read as before. Imports made before this change keep their bytes and hashes. Their raw hash still counts for duplicates.
