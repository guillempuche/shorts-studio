# A changelog file per change

Builds on: nothing

## Why

Every branch adds its lines under `[Unreleased]` in `CHANGELOG.md`, a section the release renames. A branch cut before a release and merged after it adds its lines to the version that already shipped, without a conflict or a warning. This happened once, to #53: its two entries, the new Worlds among them, sit under `2026.12.11-0`, which was tagged without them, so no release notes ever announced them and the next release would leave them out too.

We replayed all 88 pull requests against each state `main` had while they were open:

| What it cost                                     | How often                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| Entries filed under a released version           | 1 pull request, 2 entries, never announced                                   |
| The same heading twice under `[Unreleased]`      | on `main` from 2026-11-09 to 12-08 and from 12-11 to 12-27, repaired by hand |
| GitHub conflict in `CHANGELOG.md` at some moment | 14 of the 55 pull requests that touched it                                   |
| … with no other file in conflict                 | 5 pull requests, 18 hours together, 15 of them in one; none after 2026-12-11 |
| A stale copy of an edited line                   | none, in 193 versions of the file                                            |

The conflicts alone wouldn't be worth a change: each took one rebase, and most came with others. The lost entries are, because nothing reports them. Git files them the same way without `merge=union`, so dropping it wouldn't help. The next release comes while several branches are open, which is when it happens.

## What Changes

- Each change writes its entry in a file of its own, `changelog/<change>.md`, with the same headings and Markdown as `CHANGELOG.md`.
- `pnpm check` fails on a file with an unknown section or no text, and says which file and what to write.
- The release puts the files' entries in the new version's section, together with any lines still under `[Unreleased]`, each heading once, and deletes the files in the release's commit. A dry run shows the same notes and changes nothing.
- A release, and its dry run, stop when a released section has an entry its tag lacks, and name it. This protects the branches that still write under `[Unreleased]`.
- `pnpm check` refuses an entry that was already released, which a stacked branch can bring back without a conflict.
- #53's two entries go back under `[Unreleased]`, so the next notes announce them.
- The docs, the pull request template and the release and verify skills describe the files.

Lines under `[Unreleased]` keep working, so branches already open need no change, and `merge=union` stays for them.

Not part of this change: moving the existing `[Unreleased]` lines into files, requiring an entry in every pull request, and writing entries from commit messages.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dev-worktrees`: parallel branches add changelog entries without editing the same file.
- `distribution`: where a release's notes come from.

## Impact

- New: `changelog/README.md`, `scripts/check-changelog.ts`, `scripts/release-changelog.ts` and the types of the plugin it extends.
- `.release-it.json`, `package.json` (`check`), `scripts/check-links.ts`, `scripts/verify-flows.ts`, `.gitattributes`.
- `AGENTS.md`, `CONTRIBUTING.md`, `docs/worktrees.md`, `CHANGELOG.md`'s introduction, the pull request template, the `release` and `verify` skills.
- No new dependency, and no change to `release.yml`, the binaries or the version.
