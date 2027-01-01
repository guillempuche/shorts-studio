## ADDED Requirements

### Requirement: A script's file and its record SHALL be saved together

`script set` SHALL replace `script.md` only together with the `post.json` update that records it, under the post's lock. When it fails or is interrupted, `script.md` SHALL stay as it was, or absent if there was none, and no temporary file SHALL be left in the post's folder.

#### Scenario: The record can't be written

- **WHEN** a post's script is approved, and `script set` saves another text but `post.json` can't be written
- **THEN** it fails, and `script.md` still holds the approved text

#### Scenario: A post's first script can't be recorded

- **WHEN** a post has no script, and `script set` can't write `post.json`
- **THEN** it fails, and the post's folder has no `script.md`
