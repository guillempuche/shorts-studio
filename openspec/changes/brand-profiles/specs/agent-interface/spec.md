## ADDED Requirements

### Requirement: A post SHALL use the brand it was created with

`post create --brand <name>` SHALL record the brand in `post.json`, and every later command on that post SHALL read that brand's `brand.json` in place of the default one. A post without a brand SHALL use the data folder's `brand.json`.

#### Scenario: Two brands on one day

- **WHEN** post A was created with `--brand north` and post B with `--brand south`, and `draft render --day today` runs
- **THEN** A is drawn with north's look and B with south's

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
