# Design

## Context

`pnpm release` runs release-it with two plugins: the date version (`scripts/release-calver.ts`) and `@release-it/keep-a-changelog`. The second reads `CHANGELOG.md` when it starts, prints `[Unreleased]` as the notes, and before the commit renames that section to the version. release-it then stages tracked changes, commits, tags and pushes; when a step fails it restores the commit it started from. `release.yml` cuts the version's section out of `CHANGELOG.md`.

## Goals / Non-Goals

**Goals:** a file a person or an agent writes without a tool, the smallest change to the release path, and mistakes found on the pull request, not at the release.

**Non-Goals:** choosing the version from entries (it's the date), and a command that creates the file.

## Decisions

### The file is a piece of the changelog

`changelog/<change>.md` holds `### Added` and its bullets, exactly as they'd be under `[Unreleased]`, with as many headings as the change needs. There is nothing new to learn, and an entry can be moved from one place to the other as it is.

Rejected: the section in the file's name (`new-voices.added.md`), which needs two or three files for a change that adds, changes and fixes; and front matter, a second syntax for one word.

Links are written as in `CHANGELOG.md`, from the repository's root, since that's where the text ends up. `check-links` reads them so.

### The plugin extends keep-a-changelog

`scripts/release-changelog.ts` extends the plugin: after it has read `CHANGELOG.md`, the files' entries go into `[Unreleased]` in memory, and everything after that is the plugin's own work. So the dry run shows the notes without a line of code for it, and the version checks, the refusal when nothing is there and the date stay as they are. After the plugin writes `CHANGELOG.md`, ours deletes the files. release-it stages, commits and, on a failure, restores them like any tracked file.

It relies on the plugin's `changelogContent`, which isn't documented. `package.json` pins the plugin's exact version, and a test runs ours on the real one.

Rejected: a `before:init` hook that edits `CHANGELOG.md`. release-it then refuses the changed folder, and a dry run runs no hooks, so it would show the wrong notes. Also rejected: a plugin of our own in place of keep-a-changelog, which would rewrite the checks on the file's versions just before a release.

### Compared with news-fragments

[news-fragments](https://github.com/grupoboticario/news-fragments) 4.5.3 is the one kept tool we found that does this inside release-it. It doesn't fit:

|                        | Extending keep-a-changelog   | news-fragments                                                                |
| ---------------------- | ---------------------------- | ----------------------------------------------------------------------------- |
| `[Unreleased]` lines   | published with the files     | not read, so open branches' lines would be lost                               |
| Where the section goes | under `[Unreleased]`         | above the file's title, between its own markers                               |
| A file                 | several headings and entries | one entry of one type, the type in the extension                              |
| A wrong section        | `pnpm check` fails           | the file is left out in silence                                               |
| New dependencies       | none                         | itself and 7 more (handlebars, joi, moment…), and a second copy of release-it |

changesets and towncrier bring their own versioning or Python.

### Two guards for what files don't prevent

Files don't protect a branch that still writes under `[Unreleased]`. So before it writes anything, the release compares every line of the released sections with the last tag's, and stops on one the tag lacks. On today's changelog that names #53's two entries and nothing else. It runs in the release, not in `pnpm check`, because CI checks out no tags. The cost: a released entry can't be reworded any more, since the release can't tell that from a new one. It asks to undo the edit; the published notes wouldn't have changed anyway.

A release deletes the files it published, but a branch stacked on another can bring one back without a conflict. The check finds its entries in the released sections, which needs no tag.

Considered: the first guard alone, about 20 lines, with `[Unreleased]` as it is. It covers the one loss we've had, but only at the release, when someone must stop and move the line, and it leaves the conflicts and the doubled headings.

### One parser for the check and the release

`scripts/check-changelog.ts` parses the files and `[Unreleased]`, and the release uses the same function, so a mistake is found on the pull request. Beyond the headings, it refuses `## [` anywhere in an entry, where keep-a-changelog would cut the notes or stop. A heading after one space counts as a heading, as in Markdown. An unclosed code fence isn't checked: the dry run's notes are read by a person before each release. The gates run it before a release, and a dry run, which skips the gates, stops with the same message.

The check reads new files git doesn't track yet, as the other checks do. The release reads only tracked ones: release-it's clean-folder check ignores untracked files, so a draft left in the main checkout would otherwise be published and deleted, with nothing to restore it from.

### Headings in one order

Keep a Changelog's order (Added, Changed, Deprecated, Removed, Fixed, Security) decides the headings, and the file name the order under each. Both kinds go through the same merge, so a heading that `union` doubled is published once.

## Risks / Trade-offs

- [Someone keeps adding lines under `[Unreleased]`] → they're published too, but can still land in a released section after a rebase, so `docs/worktrees.md` keeps the advice to check.
- [`[Unreleased]` no longer shows all that's coming] → the introduction of `CHANGELOG.md` points to `changelog/`, and the dry run prints it whole.
- [A pull request edits an entry that was released meanwhile] → git reports a conflict, since the file is gone. That's the silent case made visible.
- [A new version of keep-a-changelog changes its internals] → the test fails on the update's pull request.

## Migration Plan

Branches already open merge as they are. Once none adds lines under `[Unreleased]`, `merge=union` and its requirement can go. Going back is one revert: until the next release, any files would move under `[Unreleased]` by hand.
