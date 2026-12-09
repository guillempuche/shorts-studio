# Design

## Context

See proposal.md, Why. What the design leans on today:

- Prompts are built in one place: `fullPrompt` in `packages/usecases/src/freshness.ts` adds `brand.imagePrompt.suffix` after the beat's prompt. Attempts already record the style they were sent with (`style` on a pending request and on each history line).
- A brand style change never makes a paid image out of date (post-manifest: "Later steps SHALL check outputs against the post's own inputs"). Characters' reference pictures do join the approval (`approvedReferences`), and a changed picture stops the run.
- The draft's hash splits the post's own inputs from the look, so a look change re-renders without blocking exports.
- Models are data in the models list. Reference-taking models declare their request field there (`reference`), so a new per-model field is data, not code.
- `post watch` (archived change review-page) serves a page on 127.0.0.1 with a token, refuses to start from an agent's shell, and writes only notes under the post's lock. Decisions are CLI-only commands that refuse without an interactive terminal.

## Goals / Non-Goals

**Goals:**
- One rule for a beat's look: beat world, else post world, else the brand's default, else the brand suffix alone.
- A decision recorded from the page carries proof that a person enrolled from the terminal made it, which an agent with a shell, MCP tools or browser automation can't produce.
- The page and the CLI share one implementation of every decision and edit.

**Non-Goals:**
- Serving the page beyond this machine, or over HTTPS.
- Accounts, sessions or several users.
- Per-world caps or budgets.

## Decisions

### Worlds live in `worlds/`, not in brand.json

A shared folder lets any brand use a world, and a second brand doesn't copy it. The brand only names `defaultWorld`. _Alternative:_ `imagePrompt.worlds` inside each brand file. Simpler to read, but it duplicates worlds across profiles, and brand profiles were kept small on purpose (brand-profiles).

### Prompt order: beat prompt, world style, brand suffix, then the avoid list

The brand suffix stays the brand's house rules and is always last among the positive phrases, so one brand can use any world without losing them. On a model the models list marks with `negativePrompt: "<field>"`, the avoid list goes in that field. Otherwise it's appended as "no a, no b". The dry run reports the route per model. _Alternative:_ the world replaces the brand suffix. Rejected: it would silently drop brand-wide rules when a world is set.

### World text is a look, references are an input

World style, avoid list and model join the attempt's record but not the image's freshness hash, exactly as the brand suffix does today, so editing a world never re-buys paid images. `post show` compares each current attempt's recorded style with the world's current text and names the beats that differ, offering a reroll dry run. Reference pictures reuse the characters' code: their hashes join what `script approve` covers, and a change stops the run with `needs-approval`. Draft hints join the look half of the draft's hash.

### Draft hints from fixed lists, drawn with ffmpeg filters

- **Motion speed:** a factor from 0.5 to 2 on the moment's speed. It's applied before the edge clamp, so a beat still never leaves its image.
- **Grades:** a short named list (for example `neutral`, `warm-film`, `cool`, `faded`, `mono`), each built from ffmpeg's own `eq`, `colorbalance` and `hue` filters. Shipping no LUT files avoids licence questions.
- **Grain and glow:** `noise` and a blurred `screen` blend, at fixed strengths.
- **Cuts:** `hard`, `crossfade` and `dip-white`, applied as a 0.3 s overlap taken from the end of the outgoing beat, so every beat's start time stays where the audio put it.

The CapCut export maps grades and cuts to CapCut's filters and transitions where a match exists, and lists the rest in `capcut/README.txt`. _Alternative:_ free-form ffmpeg filter strings in the world file. Rejected: an untrusted string in a filter graph, and no stable mapping to CapCut.

### Passkeys (WebAuthn) on `localhost`

The server keeps binding 127.0.0.1, but the page is opened at `http://localhost:<port>`. `localhost` is a secure context, and the relying-party ID `localhost` excludes the port, so one enrolled passkey keeps working across ports. User verification is required on every assertion. Credentials (public keys and ids only) live in the data folder's `review/passkeys.json`. Verification uses a maintained WebAuthn server library rather than hand-written CBOR and COSE parsing.

_Alternatives:_ MCP elicitation (depends on the client, and an agent's client could answer it); a quote recorded by the agent (forgeable); a one-time code (works, but clunky every time). These stay out of scope or are a fallback.

### The signature covers the batch, not a session

The page asks the server for a nonce, then signs with the WebAuthn challenge set to `SHA-256(nonce ‖ canonical JSON of the batch)`. The server rebuilds the batch from the request, recomputes the challenge and verifies the assertion before applying anything. A signature is valid for that batch only, once, for 5 minutes. There are no cookies or sessions to steal.

### Enrolment is the one terminal step

`review passkey add` needs an interactive terminal without an agent marker, as approvals do today. It prints and opens `http://localhost:<port>/enrol#<one-time code>`. The code lives 5 minutes and works once. An agent can start `review serve` and open pages, but it can't mint an enrolment code, and a virtual authenticator it might create through browser automation was never enrolled, so its assertions are refused.

### One implementation for the page and the CLI

Each page action calls the same operation the CLI command runs (`script approve`, `post review`, `attempt pick`, `beat set`, `caption fix` and so on) through an internal entry that skips the terminal check only when given a verified signature, and records `source: "page"`. Validation, locks, freshness and history stay identical. The MCP server never registers that entry.

### Stale batches are refused whole

Every page view carries the version of each post it shows: a hash of `post.json` and the draft's hash. A submitted batch is applied under each post's lock only if every version still matches. Otherwise nothing is applied, and the page reloads the changed parts with the user's unsent choices kept.

### `review wait` and notifications

Every applied batch appends a line to the data folder's `review/events.jsonl` (post, decisions, edits, notes, time). `review wait` watches that file from the moment it starts, with `--post`, `--day` or `--timeout` (default 30 minutes), and prints the matching events with each post's next steps. Over MCP, `review_wait` returns `pending` with a next step to call again when the client's time limit comes first. Desktop notifications go through `osascript` on macOS, `notify-send` on Linux and a PowerShell toast on Windows. Each is best effort, and `doctor` warns when none is found.

## Risks / Trade-offs

- [The user approves a batch they didn't read, because an agent filled the page] → The page lists every item in the batch above the confirm button, and the OS passkey prompt names the site. Edits made by the page itself are only ever the user's own typing.
- [An agent drives the user's real browser and triggers the passkey prompt] → It still needs the user's fingerprint or PIN on the OS prompt. The summary above the button shows what that touch signs.
- [Some browsers or OSes have no platform passkey] → A security key works, and so does the terminal fallback.
- [Crossfades raise render memory] → They only overlap 0.3 s windows. The render-memory test suite gets a case with every beat crossfading.
- [Two writers on one post: page and agent] → Version checks and the post's lock. A refused batch keeps the user's choices.
- [Removing "the page can't decide" weakens a reviewed safety rule] → The removal is explicit in the agent-interface delta, and the new rule is narrower: no record without a fresh, enrolled, user-verified signature over exactly that batch.

## Migration Plan

- Every new field is optional: posts and brands without worlds behave as before, and no file is rewritten.
- `post watch` stays as an alias of `review serve` for one release, printing the new name.
- `openspec/config.yaml`'s context line ("decisions … are CLI-only") becomes "decisions … are CLI-only or signed on the review page".
- Rollback: worlds can be ignored by unsetting them, and page decisions can be turned off with `review.pageDecisions: false` in `config.json`, which leaves the page as it was (notes only).

## Open Questions

- The exact names and filter values of the grades, settled with sample renders while building.
- The notification's wording and whether clicking it opens the page; this doesn't change what's recorded.
