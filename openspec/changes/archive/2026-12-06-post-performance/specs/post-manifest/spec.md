## ADDED Requirements

### Requirement: A published platform SHALL keep its numbers by day

`post stats` SHALL record numbers only for a platform the post is published on, each reading with the day it was read. A reading on a day already recorded SHALL replace that day's reading; other days SHALL be kept. Nothing SHALL be fetched from a platform.

#### Scenario: Not published there

- **WHEN** `post stats --platform tiktok` runs on a post published only on instagram
- **THEN** it fails with `conflict`, naming instagram, and records nothing

#### Scenario: Read again a week later

- **WHEN** numbers for instagram are recorded on two different days
- **THEN** both readings are kept, and `post report` uses the later one

#### Scenario: Read twice the same day

- **WHEN** numbers for instagram are recorded twice on the same day
- **THEN** only the second reading is kept

#### Scenario: A post written before numbers were kept

- **WHEN** a `post.json` whose published entries have no `stats` is read
- **THEN** it reads with no unknown keys

### Requirement: A reading SHALL hold known numbers on a real day

A reading SHALL hold at least one of: views, likes, comments, shares, saves and follows gained (whole numbers, zero or more), average watch seconds (zero or more), and the percentages who watched to the end and who didn't swipe away (0 to 100). Its day SHALL be `today` by default, or `--read-on`, from the platform's publish day to today in the machine's time zone.

#### Scenario: A day before publishing

- **WHEN** `post stats --read-on 2026-12-01` runs for a platform published on 2026-12-03
- **THEN** it fails with `usage` and records nothing

#### Scenario: A percentage over 100

- **WHEN** `post stats --completed-pct 140` runs
- **THEN** it fails with `usage` and records nothing

#### Scenario: No number

- **WHEN** `post stats --platform instagram` runs with no number
- **THEN** it fails with `usage` and records nothing

### Requirement: Publishing a platform again SHALL keep its readings

`post publish` for a platform the post is already published on SHALL replace its URL and AI label, and keep its first publish time and its readings.

#### Scenario: A corrected URL

- **WHEN** `post publish --platform instagram` runs again with a new URL on a post with instagram readings
- **THEN** the URL changes, and the publish time and the readings stay

## MODIFIED Requirements

### Requirement: An archived post SHALL stay as it is

Every command that changes a post or spends on it SHALL refuse an archived post with `conflict`, before it reserves or writes anything. The one exception SHALL be `post stats`, since a platform's numbers come after a post is done. A CLI run that selects posts by `--day` or `--in-stage` SHALL leave archived posts out, unless it selects stage `archived`.

#### Scenario: Spending on an archived post

- **WHEN** `image generate --yes` runs on an archived post
- **THEN** nothing is reserved or sent
- **AND** `post.json` is unchanged
- **AND** it fails with `conflict`, saying the post is archived

#### Scenario: Today's posts with one archived

- **WHEN** `draft render --day today` runs and one of today's posts is archived
- **THEN** that post is left out
- **AND** the others are rendered

#### Scenario: Reading an archived post

- **WHEN** `post show` runs on an archived post
- **THEN** it shows the post

#### Scenario: Numbers for an archived post

- **WHEN** `post stats` runs on an archived post published on instagram
- **THEN** the reading is recorded
