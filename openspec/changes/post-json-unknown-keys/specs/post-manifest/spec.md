## ADDED Requirements

### Requirement: post.json SHALL name the keys it doesn't know

Reading `post.json` SHALL name every key, at any depth, that no field takes, with its path and the closest field when one is close, and SHALL still read the post. A post with no such keys SHALL read as before.

#### Scenario: A typo on a published entry

- **WHEN** a published entry of `post.json` has `"urls"` beside its `url`
- **THEN** `post show` shows the post
- **AND** it names `published.0.urls` and the closest field, `published.0.url`

#### Scenario: A key with nothing close

- **WHEN** a beat has the key `zzz`
- **THEN** `post show` names `beats.items.0.zzz` and lists the fields a beat takes

#### Scenario: A post written by commands

- **WHEN** `post.json` has no unknown keys
- **THEN** reading and changing it work as before, and nothing is named

#### Scenario: Alternatives that take different fields

- **WHEN** a caption word edit has `drop: true` and no unknown key
- **THEN** `drop` isn't named, though the other kind of edit doesn't take it

#### Scenario: Fields of both kinds of word edit

- **WHEN** a caption word edit has both `text` and `drop`
- **THEN** `drop` is named, since the edit reads as a text edit

### Requirement: A post with unknown keys SHALL NOT be changed

Every command that refuses an archived post, and `post archive`, SHALL refuse a post with unknown keys with `failed`, before it reserves or writes anything, naming each key; the fix SHALL be the user's. An archived post SHALL be refused as archived first. A command past that check SHALL still save what it made since (a paid result, a render), dropping a key added meanwhile.

#### Scenario: A command that would drop the key

- **WHEN** `copy set` runs on a post whose `brief` has the key `titles`
- **THEN** it fails with `failed`, naming `brief.titles` and `brief.title`
- **AND** `post.json` is unchanged

#### Scenario: Spending on a post with an unknown key

- **WHEN** `image generate --yes` runs on a post with an unknown key
- **THEN** nothing is reserved or sent
- **AND** `post.json` is unchanged

#### Scenario: A key added while a paid run waits

- **WHEN** an image generation has passed its first check and the user adds an unknown key before the image arrives
- **THEN** the image is saved to the post
