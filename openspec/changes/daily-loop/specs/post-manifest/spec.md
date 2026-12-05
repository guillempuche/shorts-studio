## ADDED Requirements

### Requirement: A post SHALL keep each platform's copy

`post.json` SHALL keep a copy per platform (instagram, tiktok, youtube): hook, description, hashtags (without `#`) and call to action, and a title for youtube only. `copy set` SHALL refuse a field a platform doesn't take. The copy SHALL be no output's input: changing it SHALL NOT make a draft out of date.

#### Scenario: New copy on an approved draft

- **WHEN** the tiktok description changes on a post whose draft is approved
- **THEN** the post stays `approved`

#### Scenario: A title on instagram

- **WHEN** `copy set` gives instagram a title
- **THEN** it exits 2, naming the field, and nothing is saved
