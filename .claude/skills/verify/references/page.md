# The page flow

Read this when `pnpm verify:flows` prints `page`: a change to `post watch`, the review page, or the notes it saves. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only.

`post watch` refuses an agent's shell, so the user starts it. Never start it yourself, and never unset `CLAUDECODE` to get past the refusal.

## 1. A post with a draft

With `fake-services.sh` started: `post create`, `source import` of the sample speech, `audio transcribe`, `beat plan`, then `image import` of `image.png` on every beat, `draft render`, and `draft preview --sheet` for the strip of beats. Note the post's slug and the worktree's path.

## 2. The user starts it

Ask the user to run this in their own terminal, in the worktree, with the same `SHORTS_SANDBOX_DIR` as your shell:

```sh
bin/shorts-studio post watch --post <slug>
```

Ask them to paste the address it prints. That address holds a token: keep it out of the PR.

## 3. Walk the page in the built-in browser

1. Open the address with `preview_start` and its `url`. Take a screenshot: the draft, the beat label above it, the strip of beats, what `draft check` found, and the `post review` command to copy.
2. Play the draft, pause it near 0:02, and read the beat label. `draft preview --post <slug> --at <that time>` names the same beat.
3. Press N, type a note, then press Enter. The page says "Saved at …, beat N". `post show --post <slug>` says one note waits for the user's review.
4. Pause at a moment, then run `draft render --post <slug> --force` in your shell. Within about two seconds the page loads the new draft at the same moment, still paused.
5. Read the console for errors (`read_console_messages`).

## 4. What the page refuses

With the address's port and token, run `curl -s -o /dev/null -w '%{http_code}'` for each of these:

- a `Host: evil.example:<port>` header: 421;
- the path without the token: 404;
- `files/<another-slug>/draft?h=x`: 404;
- a POST of a note with `Origin: https://evil.example`: 403;
- an `OPTIONS` request to the notes path: 404, with no `Access-Control-*` header.

## 5. Stopping

Ask the user to press Ctrl-C in their terminal. `post watch` stops within about a second, even with the page still open. The page then says it's reconnecting.

`post review` stays the user's. Don't walk it: write it as not walked, the user's.
