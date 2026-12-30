# The notes flow

Read this when `pnpm verify:flows` prints `notes`: a change to `note export`, `post report`, the notes folder or the facts they list. Walk it in the sandbox's shell (SKILL.md step 2). The sandbox sets `SHORTS_NOTES_DIR` to `$SANDBOX/notes`, replacing any value from the user's shell or `notes.dir` in a config.json: check that the first note lands in `$SANDBOX/notes`. Never point it at the user's notes. Because of that, an empty or relative notes folder can't be walked in the sandbox; the unit tests cover them.

## 1. Posts to report on

`post create --post <date>-notes-a --title "…"` and a second post. For a published one, build it in memory (SKILL.md step 3): a scratch `.ts` in `$SANDBOX` that runs `seedPost` from `packages/usecases/src/test/posts.ts` with `published` set, on a context from `makeContext` in `packages/manifest/src/infra/node.ts` with the sandbox's folders (`testContext` needs a running test), and appends an attempt tagged with an experiment through `historyFilesLayer`. Import `effect` from `packages/usecases/node_modules/effect/dist/index.js`: `$SANDBOX` has no `node_modules`. Give one post copy with `copy set`.

## 2. note export

1. `note export --post <slug>`: `$SANDBOX/notes/<slug>.md` exists. Its frontmatter starts with `shorts-studio: "generated"` and holds the stage, experiments, attempts, spend and URLs; the body holds the copy. The folder holds no temporary file.
2. Again: the result says `unchanged: true`, and the file's modification time didn't move.
3. Replace the note with your own text without the marker, then export: `conflict` (exit 1), and the file is your text, unchanged.
4. `SHORTS_NOTES_DIR=/elsewhere note export --post <slug>`: the note still lands in `$SANDBOX/notes`.
5. `note export --day today`: one result per post.
6. Over MCP, `tools/call` `note_export` gives what the CLI's `--json` gives.

## 3. post report

1. `post report`: a Markdown table with a row per post that isn't archived.
2. `--format csv --out $SANDBOX/report.csv`, then read the file: one header line, a row per post, a hook with a comma in one quoted cell.
3. `--format json`: parses back to the result's `rows`.
4. `--day today`, `--since <date>`, `--stage posted`, `--experiment <tag>`: each keeps only its posts. `--since 2026-02-30` exits 2.
