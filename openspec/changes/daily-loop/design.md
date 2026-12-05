## Context

The loop runs from audio to an approved draft today, and stops there. The posting end of the day is done by hand:

- writing each platform's caption and hashtags;
- pasting them;
- keeping track of what went where.

This change gives the agent that end of the day. It also publishes the loop's skills over MCP, for clients without the repository. Covers and CapCut project files were split off into the `cover` and `capcut-project` changes.

## Goals / Non-Goals

**Goals:**
- Each platform's copy in `post.json`, set the way the agent sets beats, and ready to paste.
- A record of every post that the user's notes app and spreadsheets can read, written without touching the user's own notes.
- `make-shorts` and `story-direction` served by the MCP server on every protocol it speaks.

**Non-Goals:**
- Posting to platforms or reading their stats.
- Editing the user's own notes.
- Covers (the `cover` change); CapCut project files (`capcut-project`).

## Decisions

**Two-word commands.** Operation names are `noun_verb` (`commandPath`), and the CLI, next steps and the MCP instructions all build on that. So the commands are `copy set`, `note export` and `post report`, not `post copy set`. `copy` and `note` are new nouns.

**Copy: a Struct per platform.** Instagram and TikTok take hook, description, hashtags and call to action; YouTube also takes a title. Closed Structs refuse a field a platform doesn't take, over MCP too, with no runtime check. `other` gets no copy: there's nothing to check it against. The hook is the cover's text (the `cover` change reads it), separate from `script.hook`, the title on the draft.

**Copy is no output's input.** Changing it doesn't make the draft stale and needs no approval. The user reads it in `post show` and when pasting it.

**Three shapes, like `beat set`.** Flags set one platform, `--copy` sets several inline, and `--from` reads the same JSON from a file. `--hashtags` is a comma list, because operation params have no array type (as with `--model`); the JSON shapes take arrays. A field left out keeps its value; an empty one removes it, so an agent can fix one field without repeating the rest.

**Warn, don't refuse.** Platform limits change and the sources disagree:

- TikTok's caption is 2,200 characters through its posting API, and 4,000 in the app.
- Instagram went from 30 hashtags to 5 in December 2025.

A refusal built on a stale number would block a posting day, so the command saves and warns. The numbers live in `packages/domain/src/copy.ts`, and their sources and dates in `docs/research/platform-copy.md`. Characters are counted as graphemes.

**`copy.md` in the post folder, not in the export.** `capcut export` renders every clip again, so a copy changed after an export would leave an exported copy file stale with no cheap refresh. `copy set` writes `copy.md` beside `post.json` every time, and the export's README points to it.

**Notes the tool owns, not the user's notes.** The first sketch edited the user's own note's frontmatter. That design brought:

- frontmatter edge cases;
- races with sync tools;
- symlinks and creation dates to keep;
- conventions only Obsidian has.

Instead, `note export` writes whole files into `notes.dir`, a folder the user names, and the user's notes link to them. The note is plain Markdown with YAML frontmatter, so Obsidian (Bases, Dataview), Logseq and Foam can group posts by stage or experiment.

**The marker.** A file is overwritten only if its frontmatter says `shorts-studio: "generated"`, so pointing `notes.dir` at a folder of the user's own notes can't destroy one. Values are written as JSON values (valid YAML), so a URL or hook holding a newline, `#` or quotes can't add a key. `post publish` accepts any URL `URL.parse` accepts, newlines included.

**No churn.** When nothing but the sync time would change, nothing is written, so synced vaults don't see edits on every run. The write goes through a dot-named temporary file, which notes apps and sync tools ignore.

**A port for the folder.** `NotesFolder` (read a note, write a note) follows `AttemptHistory`:

- a layer on `files.ts` in providers;
- a shared contract;
- an in-memory fake.

Effect's `FileSystem` service would need `@effect/platform-node-shared` in providers, a new dependency, for one port, when every other file port uses `files.ts`. The note's text and the report's rows are pure functions in `packages/domain`.

**The report.** `post report` filters like `post list` and `attempt report`, and reuses the attempts' experiment tags and the ledger's spend per post. MCP gets the rows as data. The CLI prints Markdown, CSV or JSON, or writes them with `--out`.

**The sandbox.** `dev-sandbox.sh` already replaces the folder variables. It now also exports `SHORTS_NOTES_DIR` as the sandbox's `notes/`, since a value from the user's shell would otherwise reach branch code. Other settings variables from the shell still pass through, as they did before this change: a follow-up.

**Skills over MCP.** The Skills extension (SEP-2640, Final) is implemented by Effect 4.1.2's `McpServer.skill` on all three protocols the server speaks; a spike read the real `SKILL.md` back byte for byte on each. It also lists each file as a resource, so clients without the extension can read them. Decisions:

- **The URIs** are `skill://shorts-studio/<name>/SKILL.md`: with only `skill://make-shorts/SKILL.md`, `make-shorts` is the URI's host, and the relative link to `../story-direction/SKILL.md` resolves wrongly.
- **Links that leave a skill** become full GitHub addresses.
- **Getting the text into the binary:** the binary is compiled by Bun and the Nix package ships only `apps/` and `packages/`, so the text can't be read from `.agents/` at runtime, and Node 26 imports text only behind a flag. `pnpm skills:sync` writes `apps/mcp/src/skills.generated.ts` beside the `.claude/skills/` copy, and `--check` fails when either is stale.

## Risks / Trade-offs

- [Platform limits go stale] → only warnings, in one file, with dated sources.
- [A user edits a generated note and loses the edit] → the note's last line says edits are replaced; their own notes link to it instead.
- [An older binary writes a post with `copy`] → it reads the post (unknown keys are ignored) but drops `copy` on its next write, as for every field added before.
- [MCP hosts' support for the Skills extension is partial] → every file is also a plain resource, and the server's instructions name the `SKILL.md` address.
