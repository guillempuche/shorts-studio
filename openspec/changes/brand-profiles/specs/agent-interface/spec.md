## ADDED Requirements

### Requirement: A post SHALL use the brand it was created with

`post create --brand <name>` SHALL record the brand in `post.json`, and every later command on that post SHALL read that brand's `brand.json` in place of the default one. `SHORTS_BRAND_*` variables SHALL NOT change a brand profile. A post without a brand SHALL use the data folder's `brand.json`.

#### Scenario: Two brands on one day

- **WHEN** post A was created with `--brand north` and post B with `--brand south`, and `draft render --day today` runs
- **THEN** A is drawn with north's look and B with south's

#### Scenario: A variable in the shell

- **WHEN** `SHORTS_BRAND_IMAGE_PROMPT_SUFFIX` is set and a command runs on post A, made with `--brand north`
- **THEN** A's images get north's style, and the variable is named on stderr as changing `brand.json` only

### Requirement: A post whose brand profile is gone SHALL stop

When a post records a brand whose `brands/<name>/brand.json` no longer exists, every command on that post except `post show` SHALL fail with `not-found`, naming the file to restore. `post show` SHALL say the profile is gone, with restoring it as the user's next step.

#### Scenario: The file was removed

- **WHEN** `draft render` runs on a post made with `--brand north` after `brands/north/brand.json` was removed
- **THEN** it fails with `not-found` naming that file, and nothing is drawn in the default look

### Requirement: An unknown brand SHALL be refused

`post create --brand <name>` SHALL fail with `usage`, creating nothing, when `brands/<name>/brand.json` doesn't exist, suggesting the closest brand name.

#### Scenario: A typo

- **WHEN** `post create --brand nort` runs and only `north` exists
- **THEN** it fails with `usage`, suggesting `north`, and no post folder is made

### Requirement: Spending SHALL be shown by brand on request

`budget show --by brand` SHALL split the day's and the month's spending by the brand of the post each charge was for, with posts without a brand under the default.

#### Scenario: Split

- **WHEN** `budget show --by brand` runs after spending on posts of two brands
- **THEN** each brand's total is shown, and they add up to the day's total
