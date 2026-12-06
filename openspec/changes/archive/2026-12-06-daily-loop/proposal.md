# Daily loop

Builds on: nothing

## Why

Five posts a day only works if the agent can run the whole loop from one skill, and the posting end of the day is still done by hand: the user writes each platform's caption and hashtags, copies them out, and keeps track of what was posted where in their own notes. The rough edges only show up in real use.

## What Changes

- **`copy set`** stores each platform's hook, description, hashtags and call to action in `post.json` (and a YouTube title). It takes them by flags for one platform, inline as JSON for several, or from a file, like `beat set`. Text over a platform's limit is saved with a warning, since the limits change and the sources disagree. `post show` shows the copy, and every `copy set` writes `copy.md` in the post's folder, ready to paste, which the CapCut export's README points to.
- **`note export`** writes one Markdown note per post into a folder the user names (`notes.dir`): the stage, where it was published, the hook, the copy, its experiments, attempts and spend. Any Markdown notes app reads it, and the user's own notes link to it. It overwrites only notes it wrote itself, and never touches the user's own.
- **`post report`** lists posts, by stage, day, date range or experiment, as Markdown, CSV or JSON, for a spreadsheet or a database.
- **The skills over MCP:** the server publishes `make-shorts` and `story-direction` through the MCP Skills extension, so a client without the repository can still follow the loop.

Moved out: `cover render` is now the `cover` change, and CapCut project files are the `capcut-project` change.

Not part of this change: posting to platforms, reading platforms' stats, hosting, accounts for several users, editing the user's own notes. Improving `make-shorts` from real posting days waits for notes from those days; it gets a change of its own then. This change adds only its new commands to the skill.
