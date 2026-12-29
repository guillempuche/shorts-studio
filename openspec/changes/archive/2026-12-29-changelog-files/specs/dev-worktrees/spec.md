## ADDED Requirements

### Requirement: Each change's changelog entry SHALL be a file of its own

A change that users will notice SHALL write its changelog entry in one file named after it, `changelog/<change>.md`: one or more of the changelog's section headings, each followed by its entries in Markdown. Branches SHALL NOT need to edit CHANGELOG.md, so entries from two branches never conflict.

#### Scenario: Two branches add an entry to the same section

- **GIVEN** two branches each added a file with an entry under `### Added`
- **WHEN** one is rebased or merged after the other
- **THEN** there is no conflict, and both files are there

#### Scenario: A release is cut while a branch is open

- **GIVEN** a branch added its file before a release and merges after it
- **WHEN** the next release is cut
- **THEN** the entry is in that next version's section, not in the one already released

### Requirement: An entry that can't be published SHALL fail the checks

`pnpm check` SHALL fail on an entry file whose heading isn't one of Added, Changed, Deprecated, Removed, Fixed or Security, that has a heading with no entry, or that has no heading; on an entry a release already published; and on the same mistakes under `[Unreleased]` in CHANGELOG.md. The message SHALL name the file and what to write.

#### Scenario: An unknown section

- **WHEN** `changelog/new-voices.md` starts with `### New` and `pnpm check` runs
- **THEN** it fails, naming the file, `### New` and the sections it can use

#### Scenario: A heading with no entry

- **WHEN** `changelog/new-voices.md` holds only `### Added`
- **THEN** `pnpm check` fails, naming the file and the heading

#### Scenario: A released file comes back

- **GIVEN** a branch stacked on another whose file a release published and deleted
- **WHEN** the branch is rebased, its copy of that file comes back, and `pnpm check` runs
- **THEN** it fails, naming the file and the version that has the entry

## MODIFIED Requirements

### Requirement: Changelog lines from two branches SHALL both survive a rebase

Lines that two branches add next to each other in CHANGELOG.md SHALL both be kept when one branch is rebased on the other, with no conflict.

#### Scenario: Two branches add a line under the same heading

- **GIVEN** `main` and a branch each added a line under `[Unreleased]` → `### Added`
- **WHEN** the branch is rebased on `main`
- **THEN** the rebase finishes without a conflict, and both lines are there

#### Scenario: A branch from before the entry files

- **GIVEN** a branch that adds its line under `[Unreleased]`, merged after entries became files, with no release cut since it started
- **WHEN** the next release is cut
- **THEN** its line is published with the files' entries, under the same heading
