# Design

## Context

See proposal.md. The handoff is on `main` but in no release, so `export.json` files without the new keys exist only where `main` was run.

Midjourney doesn't document `Creation Time`. The PNG specification asks for RFC 3339 or RFC 1123 dates, and `Date.parse` reads both. One V9 download of another user's image, seen on 2026-12-28, holds RFC 1123, and its name, `Description` and XMP have the shapes the import reads. The names in it are the image's creator's. A download of the user's own image, other browsers, upscales and variations haven't been seen, so the fallbacks stay.

## Decisions

### 1. The next step never pays by surprise

`nextAfterImport` keeps the Midjourney route only when the post was exported, its script is approved, no beat has a clip request, and a beat that `canExport` allows has neither an image nor a paid request. Otherwise it is `nextOf`, as today, which already covers a post where only a paid image is left. All three ways out of an import use it, so placing a near-miss by hand no longer offers to pay for the beats the user is making in Midjourney.

On the Midjourney route the paid images come first, in steps built as `fetchSavedFix` builds its commands: one per model that sent them. `image generate --beat 1` can also generate: beat 1 changed since its request (importing beat 0 changes the picture beat 1 continues from), or beat 2 continues from beat 1. Such a step is the same call as a dry run, and its note says it pays or may pay; the dry run names the beats. A plain fetch would be refused there, with a fix that says `--yes`. A beat in a chain always gets the dry run (`inChain` in `freshness.ts`, which `post show` already uses): planning the chain is `image generate`'s work, and a dry run that comes out free costs nothing. `fetchSavedFix` misses chains today, so both use one check.

A beat that shows an imported picture isn't made again when the beat before it is (`madeAgainAfter` in `continuity.ts`), unless it's rerolled, and doesn't have an out-of-date beat before it made first. `image generate` made it again, so fetching beat 0 would have paid to replace the Midjourney picture just imported onto beat 1. `inChain` asks the same function.

_Alternative:_ `nextOf` whenever a request waits. It gives one `image generate --beat 1,2 --dry-run`, which joins the free fetch of beat 1 to paying for beat 2, the beat the user is making in Midjourney. _Not now:_ a mode of `image generate` that only fetches.

### 2. The longest prompt wins, whether current or earlier

Each beat to match has `lines`, its exported lines made from its current prompt, and `earlier`, the prompts it had before, each with its line when it was exported. A download equal to one of `lines` is its beat's. Otherwise current and earlier prompts compete: a prompt competes when it starts the download at a sentence end, or when its line equals it. The longest **prompt** wins, and on a tie the current one does.

- Lines aren't measured: an old line holds its style, so a prompt moved from beat 0 to beat 1 would lose to beat 0's old line.
- Whichever prompt wins, the beat that has it now gets the download. That covers a moved prompt under 30 characters, which can't match by its start alone, and a name that runs on into the style.
- An attempt's prompt that equals a recorded line counts as that line's prompt, and so does a Midjourney attempt's that starts with another beat's exported prompt. A download placed by hand on another beat records its whole line, with any words added in Midjourney, which would otherwise outrank the prompt it came from.
- Lines from the current prompt with an older style are in `lines`, or a new style would make every download stale.

A file matched by its name follows the same idea: a name that runs past the current line is stale when an earlier, longer line fits it better. A name cut before the two differ can't tell, and matches.

### 3. A name needs its two parts

Midjourney's names are `<display name>_<prompt>_<job>_<n>`. A stem without text on both sides of a `_` isn't one. A file that says its job in its written prompt or XMP is Midjourney's whatever its name. XMP spells that id `DigImageGUID`, which the reader missed: it only knew `DigitalImageGUID`. Photo software writes that field too, so it counts only beside the source type `trainedAlgorithmicMedia`, as in the download seen. Another AI tool that writes both would still read as Midjourney's.

### 4. One index of what is already imported

`knownImportsOf` indexes attempts by `job/index`, only when the index is known, and by hash: this post's attempts, and other posts' Midjourney ones. It is asked under the lock before copying, as today, and also before a Midjourney file is called stale, ambiguous or a near-miss. A file that would only be counted is asked about this post alone: other posts' downloads must not fill the list, nor hide the hint to unzip. A file with no index is read and hashed before the lock only when its job is already known. One file the user names is asked about this post alone: naming it for this post says it's wanted here, whatever other post has it, so it's imported, or the failure gives the command that puts it on a beat. Within a run, a file is a duplicate of one kept already by its bytes, or by its job and index.

### 5. The newest by date

`Creation Time` becomes an `Option<DateTime>`, None when it isn't there or isn't in a form we know. `newestFirst` is an Effect `Order` over the time, the index and the file's time; `Option.makeOrder` puts None below every date, so a file with no date is the oldest. The form is checked first, since `Date.parse` reads `Beat 2` as a day in 2001. EXIF's `2026:12:14 09:00:00` is read too, since text comparison ordered it before; it has no zone and is taken as UTC, so the order doesn't depend on the computer's zone.

### 6. `export.json` records the look and the pictures

Each exported beat gains optional `look` (`world`, `style`, `avoid`) and `pictures`, the name and hash of each copy made for it. The import takes the look of the line that equals the written prompt, the beat's own first since two worlds can give one line, else of the beat's last line; a record without a look, or no record, gives today's look as before.

The export deletes only `pictures`, each while its bytes still have the recorded hash. Their schema is the names the export gives, with no path in them, since the file can be edited by hand and names what is deleted. A name already taken by another file is the user's: the copy takes the next free number. A picture the last export copied, and still there, is used as it is, so names stay the same from one export to the next; its name must say the same character or world, since both may have the same image. Every picture is found before any is copied, so a missing one stops the export early.

A new copy never takes an old one's name, and the replaced copies are deleted only once `export.json` names the new ones. An export that fails deletes its own copies and puts `prompts.txt` back, so the last export stays whole. A record with no pictures, from before this change, deletes nothing.

_Alternative:_ copy into a new folder and swap it in. It would take the user's own files along or leave them behind.

A line is known by its beat and text, without `--no`. After only the avoid list changed, a download records the list last exported.

### 7. A cut-off WebP

The last chunk's last byte must be there. Earlier chunks are proven by the header after them. A missing padding byte is accepted, as decoders do.

### 8. The open page

The watcher's snapshot gains the identity of `export.json`, read as the sheets folder's is, and a change reloads the post's details. The export still writes nothing to `post.json`.

## Risks / Trade-offs

- **[A real `Creation Time` in a form `Date.parse` can't read.]** The image index, then the file's time, decide, and `attempt pick` changes it.
- **[A one-word prompt from a display name with no `_`, saved without its prompt.]** `someone_cat_<job>` still has two parts, so it counts.
- **[Leftover pictures from an export made before this change.]** They stay in the folder; the export lists the names to upload.
