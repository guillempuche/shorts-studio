# Design

## Context

Only the user may approve. An agent with a shell can send the page's requests itself, so the server can't trust the page. It trusts a passkey's signature, or, with this change, the answer macOS gives to the server itself.

## Decisions

- **macOS's own check (`LAContext`, policy `deviceOwnerAuthentication`), asked by the server.** The terminal's Confirm dialog isn't reused: it falls back to a typed "yes", and an agent that controls the screen can press its button. This prompt has no way down to either.
- **Our own small program asks, named shorts-studio,** since macOS shows the program's name. The release binary carries it. Nix and source runs use `/usr/bin/osascript`, which macOS protects, and the prompt says that name. The words go in as data, never as code.
- **A yes is one thing:** exit code 0, in time by the wall clock, and one fixed output. Everything else records nothing.
- **One prompt per person and Mac.** The lock, the wait and the clash live in the folder macOS keeps for the account (`getconf DARWIN_USER_CACHE_DIR`), which neither `$HOME` nor a setting moves. In the Bun binary `os.userInfo().homedir` follows `$HOME`, so it can't be used.
- **Two requests cancel each other,** also when the second is refused before the Mac asks (out of date, expired, against a command's rules): the person who pressed must not meet someone else's prompt with the words they expect. An agent could use up the page's one-time numbers to make that happen, so no refusal is an exception but the same press sent twice.
- **A prompt is told from another by its lock's id, not its words.** The page counts as its own only the first new prompt after its press, so one with the same words right after still brings the warning.
- **A confirmed passkey rules out the Mac's prompt.** A passkeys file that can't be read counts as having one; only a missing file counts as none.
- **Everything is checked before the prompt, and again after it.** The posts aren't locked while the Mac asks.
- **Each post is listed, checked and recorded in its own brand's context,** worked out once under the locks, so what was checked is what's recorded. The page calls the operations without the registry that does this for the terminal and MCP.
- **The record keeps its format,** with `passkey: "computer"`. Leaving the field out would break older copies that read the same files.
- **The passkey page asks for the outcome until there is one,** each request answered within 25 seconds, since a browser drops one that waits for minutes. It can only read it. The terminal's last yes stays: it stops an agent from enrolling a passkey. The page tells the person to say yes only when its own passkey was the one taken in.

## Risks

- An agent with a shell can make the prompt appear at any moment, or keep asking so that the page can't be used. The words, the page's warning and the wait lower the chance of a hurried yes. Killing the server and asking from another swaps the prompt, as deleting the files that keep the wait would. The user accepted this. The rule for the person: if you didn't just press the button, press Cancel.
- With the passkeys file gone, or on another data folder, the Mac's prompt takes over from the passkey. The user accepted this too.
- An agent that edits the posts or the program itself isn't stopped, as today.
