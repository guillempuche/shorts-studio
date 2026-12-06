## ADDED Requirements

### Requirement: Report rows SHALL say how each post was made and how it did

Each `post report` row SHALL carry the post's length (its final video's, else its draft's), its number of beats, the models of its generated images and AI clips, and per platform the latest reading with its day and the days since that platform's publish day. CSV and JSON SHALL carry every platform's every number, after the AI label columns. The Markdown table SHALL sum the counts over platforms, or show one platform's reading with `--platform`.

#### Scenario: CSV

- **WHEN** `post report --format csv` runs over a post with instagram numbers
- **THEN** the row has a column for each instagram number, its reading's day and its days after publishing

### Requirement: Notes SHALL carry each post's numbers

`note export` SHALL write the post's length, beats, models and each platform's latest reading, with its day and days after publishing, as properties.

#### Scenario: A note

- **WHEN** `note export` runs on a post with a tiktok reading of 1200 views
- **THEN** the note has a `tiktok-views` property of 1200

### Requirement: The report SHALL sort posts by a number

`post report --sort <metric>` SHALL order rows by that number, highest first, with posts that have none last. A count SHALL be summed over platforms; a rate (watch time, percentages) SHALL need `--platform`, else fail with `usage`. `--platform` SHALL keep posts published there. `--sort` and `--published` (posts published somewhere) SHALL include archived posts, unless `--stage` is given.

#### Scenario: Sorted by views

- **WHEN** `post report --sort views` runs over three published posts, one without numbers
- **THEN** the two with numbers come first by views, then the one without

#### Scenario: A rate without a platform

- **WHEN** `post report --sort completedPct` runs without `--platform`
- **THEN** it fails with `usage`, naming `--platform`

#### Scenario: Archived after publishing

- **WHEN** `post report --sort views` runs and a post with numbers is archived
- **THEN** that post is listed
