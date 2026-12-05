## ADDED Requirements

### Requirement: A published platform SHALL keep its numbers by day

`post stats` SHALL record numbers only for a platform the post is published on, each with the day they were read. Numbers read on the same day SHALL replace that day's entry; other days SHALL be kept.

#### Scenario: Not published there

- **WHEN** `post stats --platform tiktok` runs on a post published only on instagram
- **THEN** it fails with `conflict`, naming instagram, and records nothing

#### Scenario: Read again a week later

- **WHEN** numbers for instagram are recorded on two different days
- **THEN** both entries are kept, and `post report` uses the later one

### Requirement: The report SHALL put each post's numbers next to how it was made

Each `post report` row SHALL carry the latest numbers per platform, the post's length, number of beats and image models, in every format. `--sort <metric>` SHALL order rows by that metric, with posts that have no such number last.

#### Scenario: Sorted by views

- **WHEN** `post report --sort views` runs over three published posts, one without numbers
- **THEN** the two with numbers come first by views, then the one without

#### Scenario: CSV

- **WHEN** `post report --format csv` runs over a post with instagram numbers
- **THEN** the row has a column for each instagram metric
