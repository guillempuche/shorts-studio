# Changelog entries for the next release

Each change that users will notice has one file here, named after it: `changelog/<change>.md`. Branches then never edit the same lines. The next release moves every entry into its section of [CHANGELOG.md](../CHANGELOG.md), which becomes the release notes, and deletes the files.

Write the file as a piece of the changelog:

```markdown
### Added

- `voice search` lists each voice's gender.

### Fixed

- A path that starts with `~/` works over MCP, where no shell expands it.
```

- The headings are `### Added`, `### Changed`, `### Deprecated`, `### Removed`, `### Fixed` and `### Security`. Use only those the change needs.
- Every entry is a bullet that starts with `- `, in words a user follows.
- The text can't hold `## [`: the release's notes would end there.
- Write links as they'd be in CHANGELOG.md, from the repository's root: `docs/providers.md`, not `../docs/providers.md`.

`pnpm check` says what's wrong with a file, and refuses an entry that a release already published. This README is never published.
