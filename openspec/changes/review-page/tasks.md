# Tasks

## 1. Server

- [x] 1.1 `post watch` (CLI-only, interactive terminal): 127.0.0.1, a free port, a token, `Host` check, selected posts only
- [x] 1.2 Serve drafts with range requests, so browsers can seek; file hashes in addresses
- [x] 1.3 Push changes to the page when `post.json`'s revision or a file changes

## 2. Page

- [x] 2.1 Draft player with the current beat number and caption above it, from the draft's recorded beat times
- [x] 2.2 Beat strip (agent-previews' sheet), carousel slides per platform, cover, and check results
- [x] 2.3 Reload a new draft at the same moment

## 3. Notes

- [x] 3.1 The draft records its beat times in frames
- [x] 3.2 Notes at a moment: `floor(t·30)`, the beat from the draft's beat times, the draft's hash; saved under the post's lock
- [x] 3.3 Slide notes per platform, waiting for `carousel review`
- [x] 3.4 `post review --note-at`; `post review` prints the waiting notes first, takes in the current draft's, and marks older ones
- [x] 3.5 Show the command to run on the page; no way to decide from it
- [x] 3.6 Docs: reviewing in the Claude app's browser and in any other browser
- [x] 3.7 The verify skill: a `page` flow where the user starts `post watch` and the agent walks the page in the built-in browser (screenshots, a note at a moment, reload on a new draft), and checks with `curl` that a wrong `Host`, a missing token and an unselected post are refused
