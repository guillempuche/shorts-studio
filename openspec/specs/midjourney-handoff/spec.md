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

The export SHALL print one block per beat, with the beat's number, its first words, where its pictures are, and the line to paste on a line of its own. `--json` SHALL return the same data. It SHALL write `prompts.txt` and `export.json` (each beat's exact line, prompt and the time) into `<post>/midjourney/`. It SHALL replace only the files it writes there, and spend nothing.

#### Scenario: Exporting twice

- **WHEN** the export runs again after a prompt changed
- **THEN** `prompts.txt` and `export.json` hold the new line, and other files the user put in that folder are kept

### Requirement: The import SHALL read a folder of downloads

`image import --post <slug>` without `--file` SHALL read the files at the top of `--from <folder>`, or else the Downloads folder. It SHALL open only files named `.png`, `.webp`, `.jpg` or `.jpeg`, in any case, and read only their headers. Other files SHALL be counted, without being opened. In-progress downloads SHALL be counted as still downloading, and a `.zip` SHALL give a hint to unzip it first. It SHALL name the folder it read.

#### Scenario: Hundreds of unrelated files

- **WHEN** the Downloads folder holds 500 files and ten of them are this post's
- **THEN** ten images are imported and the result counts the rest without listing them

#### Scenario: A bulk download still zipped

- **WHEN** the folder holds `midjourney.zip` and no matching images
- **THEN** it fails with `usage`, naming the folder and saying to unzip the download first

### Requirement: The import SHALL match each download to its beat

A file SHALL go to the beat whose current export line equals the prompt Midjourney wrote into it. Failing that, it SHALL go to the beat whose own prompt starts that prompt, ending there or at the export's next part, provided the beat's prompt has at least 30 characters. A file with no written prompt SHALL be matched by the prompt in its name. A file matching two beats SHALL be skipped as ambiguous, with the `--file F --beat N` command that settles it.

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

A file whose written prompt matches a line from an earlier export or a prompt the beat had before, but not its current prompt, SHALL be skipped as made from an earlier prompt of that beat. A file that looks like Midjourney's, is newer than the last export and matches no beat SHALL be listed with its closest beat and its `--file --beat` command. Any other unmatched file SHALL only be counted.

#### Scenario: The prompt changed after the download

- **WHEN** beat 6's prompt was edited after the user downloaded its picture
- **THEN** the file is skipped as "made from an earlier prompt of beat 6"

### Requirement: The import SHALL skip duplicates

The folder route SHALL skip a file that is already an attempt: the same bytes in this post's history, before or after stripping, or the same Midjourney job and image index in any post's history, naming the post and beat it is on. The same file twice in one run SHALL be imported once. Skipping SHALL exit 0. A one-file import with `--file --beat` SHALL record the file again, as it does today.

#### Scenario: Importing the same folder twice

- **WHEN** the import runs twice on an unchanged folder
- **THEN** the second run imports nothing, says each image is already in, and exits 0

#### Scenario: A fork's downloads

- **WHEN** a download is already an attempt on another post, from the same job and index
- **THEN** it is skipped as "already on <post> beat N"

### Requirement: A Midjourney download SHALL be recorded as Midjourney's

A file with a Midjourney job id in its name or written prompt SHALL be recorded, by either route, with provider `midjourney`, model `midjourney-v<N>` (from its `--v`, else 9), made by AI, billed by the user's plan, its job id and image index, and the prompt it was made from. It SHALL never record the user's Midjourney name. `attempt report --by model` SHALL show its row as billed by the user's Midjourney plan, not as a cost.

#### Scenario: Comparing models

- **WHEN** a post has five Midjourney V9 attempts and three from `nano-banana-3`
- **THEN** `attempt report --by model` lists a `midjourney-v9` row billed by the user's plan beside the `nano-banana-3` row with its cost

### Requirement: Several downloads for one beat SHALL wait to be picked

When a run brings several images for one beat, the newest SHALL become the beat's image, by the time Midjourney wrote into it, then its image index, then its file time, and the others SHALL be kept beside it for `attempt pick`. An image the user picked, or one in a draft they approved, SHALL NOT be replaced: then all of them SHALL wait beside it.

#### Scenario: Two of the four

- **WHEN** the user downloads images 1 and 3 of one job for beat 2
- **THEN** image 3 is beat 2's image and image 1 is kept beside it

#### Scenario: A picked beat

- **WHEN** beat 2's image was chosen with `attempt pick` and a new download for beat 2 comes in
- **THEN** beat 2 keeps its image and the new one waits beside it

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

On a post exported for Midjourney whose script is approved, each image beat on the review page's board SHALL offer its export line to copy, beside the pictures to upload. In Storyteller the button SHALL use plain words. A post never exported SHALL show no such button. The button SHALL change nothing on the server.

#### Scenario: Copying a beat

- **WHEN** the user presses beat 3's copy button
- **THEN** beat 3's export line is on the clipboard

#### Scenario: No Midjourney account

- **WHEN** a post was never exported for Midjourney
- **THEN** its board shows no Midjourney button
