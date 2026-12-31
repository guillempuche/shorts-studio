# The page flow

Read this when `pnpm verify:flows` prints `page`: a change to `review serve`, the review page, its confirmed decisions, or the notes it saves. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only.

An agent may start `review serve`, but it never decides on the page. The sandbox sets `SHORTS_NO_OWNER_PROMPT=1`, so the Mac never asks: never unset it, since the prompt would ask the user for a real approval. Never sign a batch, never enrol a passkey (`review passkey add` refuses your shell; never unset `CLAUDECODE` to get past it), and never create a virtual authenticator. Confirming with Touch ID or the password, and enrolling and signing with a real passkey, are the user's: write them as not walked, with the steps below.

## 1. Posts in three states

With `fake-services.sh` started, for each of three posts: `post create --title`, `source import` of the sample speech, `audio transcribe`, `beat plan`, `beat set` prompts, `script set` with a hook, then `image import` of `image.png` on every beat. Render a draft for two of them (`draft render`), and leave every script unapproved. Add a fourth post with only `post create`: nothing waits on it.

## 2. Start the page

```sh
bin/shorts-studio review serve --day today --json
```

Run it in the background; its result holds the `localhost` address and how many decisions wait. That address holds a token: keep it out of the PR.

## 3. Walk the page in the built-in browser

1. Open the address with `preview_start` and its `url`. One card per post, those waiting first; the post with nothing waiting is folded to one line under them. A card with a draft shows it beside the board: each beat's picture, words, **Play from here**, its prompt box and its note box. `read_console_messages` shows no error and no CSP violation, and `document.querySelectorAll("style").length` is 0.
2. Press **Play from here** on beat 1, then N: the draft pauses in beat 1, its tile is marked current, the focus is in beat 1's note box, and a status names the beat. Type a note and press Enter: the tile lists it with its moment, and the draft's review lists it among the notes it takes in. `post show --post <slug>` says one note waits.
3. Choose Approve on a script and Ask for fixes on a draft, and edit a beat's prompt on another card: the bar counts the choices, and the progress counts only the two decisions. Pause the draft at a moment, change the post's hook with `script set`, and `draft render` it: within about two seconds the card loads the new draft at the same moment, still paused, and the note typed on it is still there. The card says it changed since you chose, and the draft's own choice is taken back; the other cards' choices stay, also after a reload.
   With a script the user approved in the sandbox, add a picture to its post's world (`world add --refs`): the card asks to approve the script again, without boxes to edit it, or offers it at its end once every image is made.
4. Press **Review and confirm**. The banner and the dialog say that asking for Touch ID is switched off here. The dialog lists each choice word for word and the terminal commands that record them, and says to run `review passkey add`. Escape closes it and puts the focus back on the button. Confirm nothing.
5. Use the page with the keyboard alone: Tab reaches every choice, the radio groups move with the arrow keys, an attempt's Pick and Reject are toggles, the folded post opens with Enter, F6 reaches the toasts, and the N switch turns the key off.
6. Inject axe-core from `apps/review-page/node_modules/axe-core/axe.min.js` with `javascript_tool` (it runs past the page's CSP) and run `axe.run()`: nothing serious or critical. Take screenshots in light and dark (`resize_window` with `colorScheme`).
7. At 375 px wide (`resize_window` with `preset: "mobile"`): the draft sits above the board, the board scrolls sideways inside its card, and `document.documentElement.scrollWidth` is 375.

## 4. What the page refuses

With the address's port and token, run `curl -s -o /dev/null -w '%{http_code}'` for each of these:

- a `Host: evil.example:<port>` header: 421;
- the path without the token: 404;
- `files/<another-slug>/draft?h=x`: 404;
- a POST of a note with `Origin: https://evil.example`: 403;
- an `OPTIONS` request to the notes path: 404, with no `Access-Control-*` header;
- `api/submit` with a batch and no assertion: 400; with a made-up assertion after `api/challenge`: 403, and the same body again: 403;
- `api/confirm` with a nonce from `api/challenge` and a batch: 403, naming the off switch, and `post show` shows nothing recorded. First check that the serving process has it: `doctor` in the same shell says it's switched off;
- `api/enrol/start` and `api/enrol/outcome` with a made-up code: 403.

Then `review passkey add` in your shell: exit 3, `needs-approval`. And `review wait --post <slug> --timeout 2s`: exit 0, `pending`, with a `since`.

## 5. Stopping

Stop the background `review serve` by its task. The page says it's reconnecting, then, after five seconds, that it closed and to ask for it again in the chat.

## Not walked: the user's

- Touch ID: with no passkey enrolled, the user runs `review serve` from their own terminal or chat app on sample posts, ticks **Approve** on a script and presses **Approve with Touch ID or password**. macOS names shorts-studio (osascript from source) and the approval; they touch the sensor. A message says it's recorded and to go back to the chat; `post show` gives the approval `via: page`. Once more with **Cancel**, once with the password, and once closing the tab while it asks: the window closes and nothing is recorded.
- Enrolling: the user runs `review passkey add` in their own terminal, creates the passkey in the browser it opens, and keeps it in the dialog. `review passkey list` shows it.
- Signing: the user opens the page at `localhost` in a browser with that passkey, chooses, presses **Review and confirm**, then **Confirm with your passkey**, and touches it. A message that stays until dismissed lists what was recorded; `post show` gives the approval `via: page`; a `review wait` started before returns it.
- A refusal: as above, but render the draft again between opening the dialog and touching the passkey. Nothing is recorded, a message says why, the draft's choice is taken back, and the note typed on it and the other choices stay.
- VoiceOver: with VoiceOver on (Cmd+F5) in Safari, move through a card: its region is named by the post, the board is a list of beats, each picture is named by its words, the radio groups by their decision, and the recorded message is read when it appears.
- Safari: the same at `http://localhost` in Safari.
