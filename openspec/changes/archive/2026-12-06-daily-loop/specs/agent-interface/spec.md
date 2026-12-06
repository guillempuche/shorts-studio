## ADDED Requirements

### Requirement: Copy SHALL be set by flags, inline or from a file

`copy set` SHALL take one platform's fields by flags (`--platform` with `--hook`, `--title`, `--description`, `--hashtags` as a comma list, `--cta`), several platforms inline as JSON (`--copy`), or the same JSON from a file (`--from`), only one of the three. A field left out SHALL keep its value; an empty one SHALL remove it. Archived posts SHALL refuse.

#### Scenario: Two shapes at once

- **WHEN** `copy set` gets both `--copy` and `--platform`
- **THEN** it exits 2 and nothing is saved

#### Scenario: Clearing a field

- **WHEN** `copy set --platform tiktok --cta ""` runs on a post whose tiktok copy has a call to action
- **THEN** the call to action is removed and the other fields are kept

### Requirement: Hashtags SHALL be words

A hashtag SHALL be letters, marks, digits and underscores, given with or without `#`, and stored without it. A repeat that differs only in case SHALL be dropped, keeping the first. A hashtag with a space or punctuation SHALL exit 2, and the fix SHALL say to separate hashtags with commas.

#### Scenario: Pasted hashtags

- **WHEN** `copy set --hashtags "#travel #budget"` runs
- **THEN** it exits 2
- **AND** the fix shows `--hashtags "travel,budget"`

### Requirement: Copy over a platform's limits SHALL be saved with a warning

`copy set` SHALL save copy that goes over a platform's limits (caption length, hashtag count, title length), and its result and `post show` SHALL list one warning per limit passed. Characters SHALL be counted as the reader sees them (graphemes).

#### Scenario: Six Instagram hashtags

- **WHEN** `copy set --platform instagram` gets six hashtags
- **THEN** all six are saved
- **AND** the result warns that Instagram uses five

### Requirement: The copy SHALL be ready to paste

Every `copy set` SHALL write `copy.md` in the post's folder: one section per platform with the title, then the text as it's pasted (description, call to action, then the hashtags with `#`). `post show` SHALL list each platform's hook, caption length and warnings.

#### Scenario: Copy for two platforms

- **WHEN** `copy set` saves instagram and tiktok copy
- **THEN** `copy.md` has an Instagram and a TikTok section

### Requirement: Notes SHALL be written only into the notes folder, and only over notes the tool wrote

`note export` SHALL write `<notes.dir>/<slug>.md`: frontmatter with the post, title, stage, created time, experiments, hook, attempts, spend and each published URL, and a body with the copy. Values SHALL be written as JSON values. It SHALL overwrite a file only when its frontmatter has `shorts-studio: "generated"`; another file SHALL be a `conflict`, left as it is.

#### Scenario: The user's own note at that path

- **WHEN** `<notes.dir>/<slug>.md` exists without the marker
- **THEN** `note export` fails with `conflict` and the file is unchanged

#### Scenario: Nothing new

- **WHEN** `note export` runs again and only the sync time would change
- **THEN** nothing is written and the result says it was unchanged

### Requirement: The notes folder SHALL be an absolute path the user sets

`notes.dir` in `config.json`, or `SHORTS_NOTES_DIR`, SHALL name the notes folder, as an absolute path. Unset, empty or relative, `note export` SHALL fail with `failed`, naming both. At `posted`, with the folder set, a post's next steps SHALL include `note export`.

#### Scenario: No folder set

- **WHEN** `note export` runs and neither `notes.dir` nor `SHORTS_NOTES_DIR` is set
- **THEN** it fails with `failed`, naming both

### Requirement: Posts SHALL be reported as rows

`post report` SHALL list one row per post (slug, created, stage, experiments, hook, attempts, spend, one URL column per platform), filtered by `--stage`, `--day`, `--since` and `--experiment`, as `--format md`, `csv` or `json`, printed or written to `--out`, replacing a file already there only with `--force`. CSV SHALL quote cells as RFC 4180 does. It SHALL change no post.

#### Scenario: A hook with a comma

- **WHEN** `post report --format csv` lists a post whose hook is `Paris, for 40 euros?`
- **THEN** the hook is one quoted cell

### Requirement: The server SHALL publish its skills

The MCP server SHALL publish `make-shorts` and `story-direction` through the MCP Skills extension (`io.modelcontextprotocol/skills`) on every protocol it speaks, at `skill://shorts-studio/<name>/SKILL.md`. Each skill file SHALL also be a resource, for clients without the extension. Links that leave a skill SHALL be full addresses.

#### Scenario: A client lists skills

- **WHEN** an MCP client with the Skills extension lists the server's skills
- **THEN** `make-shorts` and `story-direction` are listed

#### Scenario: A client without the extension

- **WHEN** a client reads `skill://shorts-studio/make-shorts/SKILL.md` as a resource
- **THEN** it gets the skill's text
