## ADDED Requirements

### Requirement: A release publishes every change's entry

The version's section in CHANGELOG.md, which the GitHub Release publishes as its notes, SHALL hold the entries under `[Unreleased]` and those of every committed file in `changelog/`, each heading once. Headings SHALL come in one fixed order; under each, the `[Unreleased]` entries come first, then the files' by file name. The release's commit SHALL delete those files.

#### Scenario: Entries of both kinds

- **GIVEN** a line under `[Unreleased]` → `### Fixed` and two files with entries under `### Added` and `### Fixed`
- **WHEN** a release is cut
- **THEN** the version's section has one `### Added` and one `### Fixed` holding all the entries, `[Unreleased]` is empty, and the files are gone from the release's commit

#### Scenario: Nothing to publish

- **WHEN** `[Unreleased]` is empty and `changelog/` has no entry
- **THEN** the release refuses before changing anything

#### Scenario: The push is refused

- **WHEN** the release's push fails
- **THEN** CHANGELOG.md and the entry files are back as they were, and no tag is left

#### Scenario: An entry nobody committed

- **WHEN** a release is cut with an untracked file in `changelog/`
- **THEN** the file is neither published nor deleted

### Requirement: A release stops when a released section gained text

A release SHALL compare the released sections of CHANGELOG.md with those in the last release's tag. When they hold a line the tag doesn't, an entry's detail included, it SHALL stop before changing anything, since no release notes would ever hold that line. It SHALL name the line, and say to move a new entry to a file, `changelog/<change>.md`, and to undo an edit to an old one. A dry run SHALL stop too.

#### Scenario: A branch from before the last release

- **GIVEN** a branch added a line under `[Unreleased]`, and merged after a release into the section that release published
- **WHEN** the next release is cut, or its dry run
- **THEN** it stops, naming the line and its section, and no file, commit or tag has changed

### Requirement: A dry run shows the notes and changes nothing

A release's dry run SHALL print the notes that a release cut then would publish, and SHALL leave every file, commit and tag as it was.

#### Scenario: Dry run with entry files

- **GIVEN** entries under `[Unreleased]` and in `changelog/`
- **WHEN** the maintainer runs the release as a dry run
- **THEN** it prints the version and all the entries in their published order, and `git status` shows no change
