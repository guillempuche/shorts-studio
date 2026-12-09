# Design

## Context

See proposal.md, Why. What the design leans on today:

- `post watch` (archived change review-page) serves a page on 127.0.0.1 with a token, refuses to start from an agent's shell, and writes only notes under the post's lock. Decisions are CLI-only commands that refuse without an interactive terminal.

## Goals / Non-Goals

**Goals:**
- A decision recorded from the page carries proof that a person enrolled from the terminal made it, which an agent with a shell, MCP tools or browser automation can't produce.
- The page and the CLI share one implementation of every decision and edit.

**Non-Goals:**
- Serving the page beyond this machine, or over HTTPS.
- Accounts, sessions or several users.
- Per-world caps or budgets.


## Decisions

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
- [Two writers on one post: page and agent] → Version checks and the post's lock. A refused batch keeps the user's choices.
- [Removing "the page can't decide" weakens a reviewed safety rule] → The removal is explicit in the agent-interface delta, and the new rule is narrower: no record without a fresh, enrolled, user-verified signature over exactly that batch.


## Migration Plan

- `post watch` stays as an alias of `review serve` for one release, printing the new name.
- `openspec/config.yaml`'s context line ("decisions … are CLI-only") becomes "decisions … are CLI-only or signed on the review page".

- Rollback: page decisions can be turned off with `review.pageDecisions: false` in `config.json`, which leaves the page as it was (notes only).

## Open Questions

Notes from planning image-worlds (2026-12-09), to settle when this change is planned:

- **WebAuthn library:** `@simplewebauthn/server` (MIT). 14.2.0 was published 2026-12-08T20:56Z, past the one-day release-age window from 2026-12-09T20:56Z. It brings about ten `@peculiar/*` packages. The lighter alternative is `@oslojs/webauthn`, with WebCrypto checks. The page uses `navigator.credentials` directly.
- **Address:** `Host` accepts `localhost:<port>` and `127.0.0.1:<port>`. Safari's WebAuthn on `http://localhost` needs a real check.
- **`review wait`** ends on the first matching event, on `--timeout` (exit 0 with `pending`), or on Ctrl-C.
- **Notifications:** the notification's wording, and whether clicking it opens the page.
