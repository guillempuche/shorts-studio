# Spec Delta

## ADDED Requirements

### Requirement: A misspelt post name SHALL suggest the closest one

When no post is the name given with a date in front, `not-found` SHALL suggest up to three posts with the closest name, dates aside: nearest in days to a date given, else newest first. Its first steps SHALL show them, and say each is a guess to check before changing anything. `post list` SHALL come after it, marked `or`. No command SHALL run on the guess, nor any step but `post show` name it.

#### Scenario: A typo in the name

- **WHEN** a client calls `post_show` with `{ post: "grandmas-bakrey" }` and the closest post is `2026-11-08-grandmas-bakery`
- **THEN** it fails with `not-found`, asking whether that post was meant
- **AND** its first step is `post_show` with `{ post: "2026-11-08-grandmas-bakery" }`

#### Scenario: A typo in the date

- **WHEN** `post show --post 2026-11-09-demo` runs, and `2026-11-08-demo` and `2026-10-01-demo` exist
- **THEN** its first step shows `2026-11-08-demo`, and the next one `2026-10-01-demo`

#### Scenario: A command that changes a post

- **WHEN** `post_archive` or `beat_set` is called with a misspelt name
- **THEN** it fails with `not-found`, no post changes, and its first step is `post_show`

#### Scenario: Two posts with the closest name

- **WHEN** the closest name is that of posts from two days, and the name was given without a date
- **THEN** both are suggested, newest first

#### Scenario: Names equally close

- **WHEN** `post show --post tip-3` runs, and posts named `tip-1`, `tip-2` and `tip-4` exist
- **THEN** all three are suggested, then `post list`

### Requirement: A post's name SHALL be understood as people write it

When a post that must exist is given a name that can't be one, such as "Grandmas Bakery", the answer SHALL be `not-found`, with posts suggested as for a misspelt name. Only for that guess, the name SHALL be read in lower case, without accents and apostrophes, and with dashes for spaces and other signs. Even an exact match SHALL be a guess. With nothing left to compare, the only step SHALL be `post list`. The name given SHALL never be looked up on disk.

#### Scenario: A name with capitals and spaces

- **WHEN** a client calls `post_archive` with `{ post: "Grandmas Bakery" }`, and `2026-11-08-grandmas-bakery` exists
- **THEN** it fails with `not-found` and no post changes
- **AND** its steps are `post_show` with `{ post: "2026-11-08-grandmas-bakery" }`, as a guess, then `post_list`

#### Scenario: Nothing to compare

- **WHEN** `post_show` is called with `{ post: "日本語" }`
- **THEN** it fails with `not-found`, and its only step is `post_list`

#### Scenario: A path

- **WHEN** `post_show` is called with `{ post: "../x" }`
- **THEN** it fails with `not-found`, and nothing outside the posts folder is read

#### Scenario: A new post

- **WHEN** `post create --post "My Post"` runs
- **THEN** it fails with `usage`, saying to use lowercase letters, digits and dashes

### Requirement: The server SHALL say to ask which post is meant

The server's instructions SHALL say that, when the user could mean several posts, the agent asks which one before it changes any.

#### Scenario: Two posts and "change the look"

- **WHEN** a client reads the server's instructions
- **THEN** they say to ask which post before changing any, when several could be meant

### Requirement: The server SHALL say what a yes covers

The server's instructions SHALL say that, for a post's images, voice-over and music, an estimate shown before the user approved the script isn't their yes, and is shown again before a call with `yes: true`. They SHALL leave out the looks tried before the approval.

#### Scenario: An estimate from before the approval

- **WHEN** the user said yes to an estimate for the post's images, and approved the script after it
- **THEN** the instructions tell the agent to show the estimate again before it calls `image_generate` with `yes: true`

#### Scenario: Looks paid for before the approval

- **WHEN** the script isn't approved, and the user says yes to the estimate of `world_offer`
- **THEN** that yes counts: the agent calls `world_offer` with `yes: true`, and the looks are drawn

## MODIFIED Requirements

### Requirement: A post not found SHALL suggest the one meant

When no post has the given slug and it doesn't stand for exactly one, the `not-found` error SHALL suggest the posts meant: its fix and its `nextSteps` SHALL name each post whose slug is that slug with a date in front, else the posts with the closest name, else point at `post list`.

#### Scenario: The slug without its date

- **WHEN** `post show --post ax-test` runs and the only matching post is `2026-11-08-ax-test`
- **THEN** it shows `2026-11-08-ax-test`

#### Scenario: Several dated posts

- **WHEN** `post show --post ax-test` runs and `2026-11-08-ax-test` and `2026-11-09-ax-test` both exist
- **THEN** it fails with `not-found`
- **AND** the fix names both
- **AND** `nextSteps` holds a `post_show` step for each

#### Scenario: One of them archived

- **WHEN** `post show --post ax-test` runs, `2026-11-08-ax-test` is archived and `2026-11-09-ax-test` isn't
- **THEN** it fails with `not-found` and names both

#### Scenario: No post like it

- **WHEN** `post show --post nope` runs, no slug ends in `nope` and no post's name is close to it
- **THEN** its first step is the tool `post_list`

### Requirement: One world's looks SHALL always be shown

Up to three looks, as many as one world's scenes or one offer, SHALL never be left out for their size, so they can be compared in one result: they SHALL be made smaller still, down to 128 pixels on the long side.

#### Scenario: One world's detailed scenes

- **WHEN** a client samples one world with three scenes, and one look alone is over the limit at 384 pixels
- **THEN** all three come back, smaller
