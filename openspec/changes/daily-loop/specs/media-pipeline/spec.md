## ADDED Requirements

### Requirement: The CapCut export SHALL point to the copy

The CapCut export's README SHALL say that the text to paste for each platform is in the post's `copy.md`, which `copy set` writes, whether the copy is set before or after the export.

#### Scenario: Copy set after the export

- **WHEN** `capcut export` runs on a post with no copy yet
- **THEN** its README names `copy.md` and `copy set`
