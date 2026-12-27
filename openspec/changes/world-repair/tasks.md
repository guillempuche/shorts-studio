# Tasks

## 1. Repair

- [x] 1.1 `repairWorldText` keeps, renames and drops as the design's table says; verify with a test per row, and one that whatever it keeps reads back as a world once it has a style
- [x] 1.2 `world add --repair show|save` on the CLI and MCP; verify with a test per scenario of the spec, with the file's bytes and pictures compared before and after
- [x] 1.3 `save` needs the hash `show` gave, which covers the file, the fields and new pictures, and both say what a repair means elsewhere; verify with tests for a changed file, a missing hash and a save sent twice, and with posts whose images, approval and draft are judged after a repair
- [x] 1.4 World files are read as UTF-8, with or without a byte order mark; verify with a Latin-1 file and one with the mark, both listed and repaired

## 2. Steps and words

- [x] 2.1 A broken world's step and error run the repair, and a deleted one's offer making it again; verify with the next-step tests of both, for creator and storyteller posts
- [x] 2.2 `post history` gives each attempt's world, style and avoid list; verify with a history test
- [x] 2.3 The skills, docs, doctor's and `world check`'s fixes say it; verify with `pnpm skills:sync` and `pnpm check-links`

## 3. Integration

- [x] 3.1 Walk a broken and a deleted world with only the MCP tools, with the verify skill, and add the walk to its `references/worlds.md`
- [x] 3.2 Review the diff's Effect code against the installed source
