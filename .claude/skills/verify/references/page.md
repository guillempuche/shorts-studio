# The page flow

Read this when `pnpm verify:flows` prints `page`: a change to `review serve`, the review page, its signed decisions, or the notes it saves. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only.

An agent may start `review serve`, but it never decides on the page: never sign a batch, never enrol a passkey (`review passkey add` refuses your shell; never unset `CLAUDECODE` to get past it), and never create a virtual authenticator. Enrolling and signing with a real passkey are the user's: write them as not walked, with the steps below.

## 1. A post with a script and a draft

With `fake-services.sh` started: `post create`, `source import` of the sample speech, `audio transcribe`, `beat plan`, `beat set` prompts, `script set`, then `image import` of `image.png` on every beat, `draft render`, and `draft preview --sheet` for the strip of beats. Leave the script unapproved, so the inbox lists it. Note the post's slug.

## 2. Start the page

```sh
bin/shorts-studio review serve --post <slug> --json
```

Run it in the background; its result holds the `localhost` address and how many decisions wait. That address holds a token: keep it out of the PR.

## 3. Walk the page in the built-in browser

1. Open the address with `preview_start` and its `url`. Take a screenshot: the inbox lists the script (with its prompts) and the draft; below it, the draft, the beat label, the strip of beats and what `draft check` found.
2. Choose "Approve" on the script and type a beat note on the draft, then let the page refresh (run `post show` or `draft check` in your shell): the choices are still there.
3. Press **Review your choices**. With no passkey enrolled, the summary lists each choice and the terminal commands that record them, and says to run `review passkey add`. Confirm nothing.
4. Play the draft, pause it near 0:02, press N, type a note, press Enter: "Saved at …, beat N". `post show --post <slug>` says one note waits.
5. Pause at a moment, then run `draft render --post <slug> --force` in your shell. Within about two seconds the page loads the new draft at the same moment, still paused.
6. Use the page with the keyboard alone: Tab reaches every choice, the summary takes the focus when it opens, and the `N` shortcut can be turned off.
7. Read the console for errors (`read_console_messages`).

## 4. What the page refuses

With the address's port and token, run `curl -s -o /dev/null -w '%{http_code}'` for each of these:

- a `Host: evil.example:<port>` header: 421;
- the path without the token: 404;
- `files/<another-slug>/draft?h=x`: 404;
- a POST of a note with `Origin: https://evil.example`: 403;
- an `OPTIONS` request to the notes path: 404, with no `Access-Control-*` header;
- `api/submit` with a batch and no assertion: 400; with a made-up assertion after `api/challenge`: 403, and the same body again: 403;
- `api/enrol/start` with a made-up code: 403.

Then `review passkey add` in your shell: exit 3, `needs-approval`. And `review wait --post <slug> --timeout 2s`: exit 0, `pending`, with a `since`.

## 5. Stopping

Stop the background `review serve` by its task. The page says it's reconnecting.

## Not walked: the user's

- Enrolling: the user runs `review passkey add` in their own terminal, creates the passkey in the browser it opens, and keeps it in the dialog. `review passkey list` shows it.
- Signing: the user opens the page at `localhost` in a browser with that passkey, chooses, presses **Review your choices**, then **Confirm with your passkey**, and touches it. The receipt lists what was recorded; `post show` gives the approval `via: page`; a `review wait` started before returns it.
- Safari: the same at `http://localhost` in Safari.
