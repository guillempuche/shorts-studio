# midjourney-handoff Specification

## Purpose

A post's images can be made by hand in Midjourney's own web app, which has no API and forbids automation: shorts-studio exports each beat's prompt ready to paste, and imports the user's downloads back onto their beats as attempts billed to the user's own plan, without ever driving Midjourney.

## Requirements

### Requirement: Nothing SHALL drive Midjourney

shorts-studio SHALL NOT call, fetch, script or automate Midjourney in any way. The `image export` and `image import` tool descriptions, and the `make-shorts` and `storyteller` skills, SHALL tell agents never to open, fetch, upload to or drive midjourney.com with any tool, even when the user asks, and to leave that part to the user. No output SHALL show a Midjourney job as a URL.

#### Scenario: The user asks the agent to do it

- **WHEN** a user tells the agent "just make them in Midjourney for me"
- **THEN** the skill tells the agent to explain that the user does that part, and to give the export instead

### Requirement: The export SHALL give one ready-to-paste prompt per beat

`image export --for midjourney` SHALL give each image beat one line to paste. The line holds the beat's prompt, its characters' traits, `Style:` with the world's style, and the brand suffix, followed by ` --no` with the world's avoid list, then ` --ar 9:16 --v 9`. Newlines, `--` and `::` inside the text SHALL be removed. A beat whose line would pass 4,096 characters SHALL be skipped, with a fix to shorten its prompt.

#### Scenario: A beat in a world with an avoid list

- **WHEN** beat 2's prompt is "a lighthouse at dusk" in a world with style "soft film grain" and avoid list "text, logos"
- **THEN** its line starts "a lighthouse at dusk." and ends "--no text, logos --ar 9:16 --v 9"

#### Scenario: A prompt that is too long

- **WHEN** beat 4's line would be 5,000 characters
- **THEN** beat 4 is listed as skipped with "shorten the prompt" and the other beats are exported

### Requirement: The export SHALL follow the approved script

`image export` SHALL refuse with `needs-approval`, naming the user's `script approve` step, while the post's script isn't approved, as `image generate` does. It SHALL skip, with a reason, a beat that shows a clip or has a clip request, and a beat with a paid request not yet fetched. With `--missing` it SHALL list only the beats that have no image of their own, and with `--beat` only the beats named.

#### Scenario: Not approved yet

- **WHEN** `image export --post p` runs before the script is approved
- **THEN** it fails with `needs-approval` and writes nothing

#### Scenario: The second pass

- **WHEN** beats 0–7 have Midjourney images and `image export --missing` runs
- **THEN** it lists only beats 8 and 9

### Requirement: The export SHALL say what to upload and what it costs

For each beat the export SHALL copy into `<post>/midjourney/beat-NN/`, under short names, up to 4 of its characters' approved pictures and its world's pictures, and for a continuing beat say to drag the earlier beat's chosen picture from Midjourney's page. It SHALL say Midjourney bills the user's own plan outside shorts-studio's caps. Unless `midjourney.stealth` is true, it SHALL say the images, and pictures of people uploaded, are public on Midjourney.

#### Scenario: A beat with a character

- **WHEN** beat 1 shows a character with three approved pictures
- **THEN** the three files are in `midjourney/beat-01/`, and the beat's entry says they are public on Midjourney unless the user has Stealth mode

#### Scenario: The user has Stealth mode

- **WHEN** `midjourney.stealth` is true in config.json
- **THEN** the export has the billing line and no public lines

### Requirement: The export SHALL be written where the user can find it

The export SHALL print one block per beat, with the beat's number, its first words, where its pictures are, and the line to paste on a line of its own. `--json` SHALL return the same data. It SHALL write `prompts.txt` and `export.json` (the time, and each beat's exact line, prompt, look, and the name and hash of each picture copied for it) into `<post>/midjourney/`. It SHALL spend nothing.

#### Scenario: Exporting twice

- **WHEN** the export runs again after a prompt changed
- **THEN** `prompts.txt` and `export.json` hold the new line, and other files the user put in that folder are kept

### Requirement: The import SHALL read a folder of downloads

`image import --post <slug>` without `--file` SHALL read the files at the top of `--from <folder>`, or else the Downloads folder. It SHALL open only files named `.png`, `.webp`, `.jpg` or `.jpeg`, in any case, and read only the headers of one that has no beat and no job already imported. Other files SHALL be counted unopened, in-progress downloads as still downloading, and a `.zip` SHALL give a hint to unzip it first. It SHALL name the folder it read.

#### Scenario: Hundreds of unrelated files

- **WHEN** the Downloads folder holds 500 files and ten of them are this post's
- **THEN** ten images are imported and the result counts the rest without listing them

#### Scenario: A bulk download still zipped

- **WHEN** the folder holds `midjourney.zip` and no matching images
- **THEN** it fails with `usage`, naming the folder and saying to unzip the download first

### Requirement: The import SHALL match each download to its beat

A file SHALL go to the beat with a line, exported from its current prompt, that equals the prompt Midjourney wrote into it. Failing that, it SHALL go to the beat whose own prompt starts that prompt, ending there or at the export's next part, provided it has at least 30 characters. A file with no written prompt SHALL be matched by the prompt in its name. A file matching two beats SHALL be skipped as ambiguous, with the `--file F --beat N` command that settles it.

#### Scenario: A download with its prompt inside

- **WHEN** a PNG's written prompt is beat 3's export line followed by its parameters and job id
- **THEN** it is imported onto beat 3

#### Scenario: A WebP saved without its prompt

- **WHEN** `someone_a_lighthouse_at_dusk_soft_film_<uuid>_2.webp` has no written prompt and only beat 2's prompt starts "a lighthouse at dusk soft film"
- **THEN** it is imported onto beat 2

#### Scenario: Two beats with the same start

- **WHEN** a file without a written prompt fits beats 4 and 5
- **THEN** it is skipped as ambiguous, with `image import --post p --file <path> --beat <4 or 5>`

### Requirement: The import SHALL tell stale and missed downloads apart

A file made from an earlier prompt of a beat, by its written prompt or its name, SHALL be skipped as such, unless a current prompt at least as long fits it too. A file that looks like Midjourney's, is newer than the last export and matches no beat SHALL be listed with its closest beat and its `--file --beat` command. A file already imported on this post SHALL be neither. Any other unmatched file SHALL only be counted.

#### Scenario: The prompt changed after the download

- **WHEN** beat 6's prompt was edited after the user downloaded its picture
- **THEN** the file is skipped as "made from an earlier prompt of beat 6"

#### Scenario: A prompt shortened by a sentence

- **WHEN** beat 6's prompt lost its last sentence after the user downloaded its picture
- **THEN** the file is skipped as "made from an earlier prompt of beat 6", though it starts with the current prompt

#### Scenario: A prompt moved to another beat

- **WHEN** beats 0 and 1 swapped prompts after an export in a styled world, and a download made from beat 0's old line comes in
- **THEN** it is imported onto beat 1

#### Scenario: A short prompt moved to another beat

- **WHEN** those prompts have fewer than 30 characters, or the download has only its name to match
- **THEN** it is imported onto beat 1 all the same

#### Scenario: A download with words added, put on another beat

- **WHEN** beat 1's line was pasted with a sentence more, and the user put one of its images on beat 0 with `--beat 0`
- **THEN** the next image of that job is imported onto beat 1

#### Scenario: Only the world's style changed

- **WHEN** beat 6 keeps its prompt and its world has a new style since the export
- **THEN** a download made from the old line is still imported onto beat 6

#### Scenario: The prompt changed after the import

- **WHEN** beat 6's download was imported, and then its prompt was edited and approved
- **THEN** a second import says the file is already imported, not made from an earlier prompt

### Requirement: The import SHALL skip duplicates

The folder route SHALL skip a file that is already an attempt, naming the post and beat it is on: the same bytes in this post's history, before or after stripping, or the same Midjourney image in any post's. One file named by the user SHALL be looked up in this post alone. A Midjourney image is known by its job and index, or by its bytes when its index isn't known. The same one twice in one run SHALL be imported once. Skipping SHALL exit 0. With `--file --beat` a file SHALL be recorded again.

#### Scenario: Importing the same folder twice

- **WHEN** the import runs twice on an unchanged folder
- **THEN** the second run imports nothing, says each image is already in, and exits 0

#### Scenario: A fork's downloads

- **WHEN** a download is already an attempt on another post, from the same job and index
- **THEN** it is skipped as "already on <post> beat N"

#### Scenario: Two renamed images of one job

- **WHEN** images 0 and 1 of a job were renamed so their names give no index, and image 0 is already imported
- **THEN** image 1 is imported too

#### Scenario: One image in two formats

- **WHEN** a folder holds image 0 of a job as a PNG and as a WebP
- **THEN** one is imported and the other is skipped as already in

#### Scenario: One file that is on another post

- **WHEN** the user names one file, without a beat, that is on another post
- **THEN** it is imported onto the beat here it matches, or else fails with the command that puts it on one

### Requirement: A Midjourney download SHALL be recorded as Midjourney's

A file that is Midjourney's SHALL be recorded, by either route, with provider `midjourney`, model `midjourney-v<N>` (from its `--v`, else 9), made by AI, billed by the user's plan, its job id and image index, the prompt it was made from, and the look its line was last exported with. It SHALL never record the Midjourney name written in it, which is its creator's. `attempt report --by model` and `post history` SHALL show it as billed by the user's own plan, not as a cost.

#### Scenario: Comparing models

- **WHEN** a post has five Midjourney V9 attempts and three from `nano-banana-3`
- **THEN** `attempt report --by model` lists a `midjourney-v9` row billed by the user's plan beside the `nano-banana-3` row with its cost

#### Scenario: The world changed since the export

- **WHEN** a line exported in world `film` comes back after the post moved to world `ink`
- **THEN** its attempt records `film` and the style it was exported with

### Requirement: Several downloads for one beat SHALL wait to be picked

When a run brings several images for one beat, the newest SHALL become the beat's image, by the date Midjourney wrote into it, then its image index, then its file time, and the others SHALL be kept beside it for `attempt pick`. A file with no date, or one not in a known form (RFC 1123, RFC 3339 or EXIF's), SHALL count as older than one with a date. An image the user picked, or one in a draft they approved, SHALL NOT be replaced: then all of them SHALL wait beside it.

#### Scenario: Two of the four

- **WHEN** the user downloads images 1 and 3 of one job for beat 2
- **THEN** image 3 is beat 2's image and image 1 is kept beside it

#### Scenario: A picked beat

- **WHEN** beat 2's image was chosen with `attempt pick` and a new download for beat 2 comes in
- **THEN** beat 2 keeps its image and the new one waits beside it

#### Scenario: Dates that don't sort as text

- **WHEN** beat 2's downloads say "Wed, 09 Dec 2026 10:00:00 GMT" and "Fri, 11 Dec 2026 10:00:00 GMT"
- **THEN** the one from 11 December is beat 2's image

#### Scenario: Text that only holds a number

- **WHEN** one of beat 2's downloads says "Beat 2099" as its date, and another says "Fri, 11 Dec 2026 10:00:00 GMT"
- **THEN** the one with a date is beat 2's image

### Requirement: A Midjourney download SHALL be 9:16

A file recognised as Midjourney's whose width over height is more than 2% from 9:16 SHALL be refused, saying to make it with `--ar 9:16`. Images smaller than 1344×2400 SHALL be imported with one warning for the run, naming their beats and the upscale that makes them sharp.

#### Scenario: A square download

- **WHEN** a Midjourney download is 1024×1024
- **THEN** it is refused with "make it with --ar 9:16" and the other files still import

### Requirement: The import SHALL keep beats' requests and links safe

The folder route SHALL refuse, beat by beat, a beat with a paid request not yet fetched, naming the fetch, and a beat with a clip request, and import the other beats. It SHALL hold the post's images lock for the whole run, and while `image generate` holds it, fail with `conflict` after waiting, importing nothing. When a later beat continues from a beat that got a new image and has an image made by a provider, it SHALL say that beat is now out of date.

#### Scenario: A generation is running

- **WHEN** `image generate` is running on the post and the import starts
- **THEN** after waiting it fails with `conflict` naming `image generate`, and nothing is copied

### Requirement: The Downloads folder SHALL be the user's own

The default folder SHALL be `SHORTS_DOWNLOADS_DIR` when set, else on Linux the desktop's download folder (`XDG_DOWNLOAD_DIR`), else `Downloads` in the home folder. `SHORTS_DOWNLOADS_DIR` SHALL NOT count as an unknown setting. `doctor` SHALL show the folder without failing when it is missing. A folder the system won't let shorts-studio read SHALL fail with `usage`, saying where to allow it or to pass `--from`. The worktree sandbox SHALL point it inside the sandbox.

#### Scenario: A Linux desktop in Catalan

- **WHEN** `~/.config/user-dirs.dirs` sets `XDG_DOWNLOAD_DIR="$HOME/Baixades"`
- **THEN** the import reads `~/Baixades`

#### Scenario: macOS hasn't allowed the folder

- **WHEN** reading the Downloads folder is refused by the system
- **THEN** it fails with `usage`, naming System Settings, Privacy & Security, Files and Folders, and `--from`

### Requirement: The review page SHALL offer the Midjourney line to copy

On a post exported for Midjourney whose script is approved, each image beat on the review page's board SHALL offer its export line to copy, beside the pictures to upload. In Storyteller the button SHALL use plain words. A post never exported SHALL show no such button. The button SHALL change nothing on the server. A page already open SHALL show the buttons once the post is exported.

#### Scenario: Copying a beat

- **WHEN** the user presses beat 3's copy button
- **THEN** beat 3's export line is on the clipboard

#### Scenario: No Midjourney account

- **WHEN** a post was never exported for Midjourney
- **THEN** its board shows no Midjourney button

#### Scenario: Exported while the page is open

- **WHEN** the review page is open on a post and `image export` runs on it
- **THEN** the page shows its copy buttons without being reloaded

### Requirement: The import SHALL name the right next step

On a post exported for Midjourney, with its script approved and no AI clip being made, an import's next step SHALL be the user's: make in Midjourney the beats that have a prompt and nothing to show. A paid image not yet fetched SHALL come first, and its beat SHALL NOT be sent to Midjourney. When fetching it would or may also pay for a new image, that step SHALL be a dry run and say so. Otherwise the next step SHALL be the post's own, as `post show` gives it.

#### Scenario: A paid image is waiting

- **WHEN** beat 0's download is imported while beat 1's paid image waits to be fetched and beat 2 has nothing
- **THEN** the first step fetches beat 1 alone, and the next ones send only beat 2 to Midjourney

#### Scenario: Fetching would also pay

- **WHEN** beat 1's paid image waits, beat 2 continues from beat 1 and has nothing, and beat 0's download is imported
- **THEN** the first step is a dry run that says it may pay, and its estimate names beat 2

#### Scenario: The next beat shows a Midjourney picture

- **WHEN** beat 0's paid image waits, and beat 1, which continues from beat 0, gets its Midjourney download
- **THEN** the first step fetches beat 0 at no cost, and beat 1 keeps its picture

#### Scenario: Only a paid image is left

- **WHEN** an import leaves no beat to make in Midjourney and beat 1's paid image waits
- **THEN** the next step is the post's own, once

#### Scenario: The script changed since its approval

- **WHEN** an import runs after a prompt was edited and not approved again
- **THEN** its next steps ask for the user's approval, on the review page first where that can confirm, not for an export that would be refused

#### Scenario: A near-miss placed by hand

- **WHEN** `image import --file F --beat 0` runs on an exported post whose beat 2 has nothing
- **THEN** its next step sends beat 2 to Midjourney, not to a paid `image generate`

### Requirement: Only a download's own marks SHALL make a file Midjourney's

A file SHALL count as Midjourney's when its written prompt holds a Midjourney job id, when its XMP holds an image GUID and says AI made it, or when its name holds a display name, a prompt and a job id, as Midjourney's downloads do. A name that is only a UUID, or one word and a UUID, SHALL NOT make it so.

#### Scenario: A photo named with a UUID

- **WHEN** the user's own `6F9619FF-8B86-4D01-B42D-00CF4FC964FF.jpg` is imported onto beat 0
- **THEN** beat 0 doesn't count as made by AI

#### Scenario: A camera photo with an image GUID

- **WHEN** the user's photo has a UUID in XMP's `DigImageGUID` and a source type of `digitalCapture`
- **THEN** it doesn't count as Midjourney's

#### Scenario: A download the user renamed

- **WHEN** a download renamed `cover.png` still holds the prompt and job id Midjourney wrote into it
- **THEN** it is recorded as Midjourney's

#### Scenario: A renamed download with only its XMP

- **WHEN** a download renamed `cover.png` says its job only in XMP's `DigImageGUID`, beside the source type `trainedAlgorithmicMedia`
- **THEN** it is recorded as Midjourney's

### Requirement: The export SHALL keep the user's files

In `<post>/midjourney/`, the export SHALL replace only `prompts.txt`, `export.json` and the pictures an earlier export recorded copying, each while its bytes are still that copy's. It SHALL NOT delete or write over any other file there: a picture whose name is taken SHALL be copied under the next free number, and one already copied SHALL keep its name. An export that fails SHALL leave the last one whole.

#### Scenario: The user's own numbered photo

- **WHEN** the user keeps `photo-1.jpg` in `midjourney/beat-00/` and the export runs again
- **THEN** `photo-1.jpg` is still there

#### Scenario: The user's file has the picture's name

- **WHEN** the user keeps their own `style-1.jpg` in `midjourney/beat-00/` and the beat gains its first style picture
- **THEN** their file is unchanged, and the export copies and names `style-2.jpg`

#### Scenario: The user's file in place of a copy

- **WHEN** the user saves their own file over the `style-1.jpg` an export copied, and the export runs again
- **THEN** their file is unchanged, and the picture is copied as `style-2.jpg`

#### Scenario: A character with fewer pictures

- **WHEN** a character had two pictures at the last export and has one now
- **THEN** the second picture that export copied is gone

#### Scenario: An export that fails

- **WHEN** an export copies pictures and then can't write `prompts.txt`
- **THEN** the pictures it copied are gone, and the last export's pictures, `prompts.txt` and `export.json` are as they were
