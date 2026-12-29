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

The server keeps binding 127.0.0.1, but the page is opened at `http://localhost:<port>`. `localhost` is a secure context, and the relying-party ID `localhost` excludes the port, so one enrolled passkey keeps working across ports. A page opened at `127.0.0.1` can't sign (the rpId wouldn't match) and links to the `localhost` address. User verification is required on every assertion. Credentials (public keys and ids only) live in the data folder's `review/passkeys.json`.

Verification uses `@passwordless-id/webauthn` 2.5.0: no dependencies, published with npm provenance, MIT, built on WebCrypto (Node and the Bun-compiled binary both run it). It checks the signature, the rpId hash, the client data's type, origin, challenge and `crossOrigin`, user presence and verification, and a counter that must go up once it isn't zero. We pass the exact origin `http://localhost:<port>` (another `localhost` port is another origin) and `domain: "localhost"`, and take the key's algorithm from the stored passkey, never from the request. Only ES256 and RS256 are offered at enrolment. `doctor` verifies a built-in test vector, so every release binary proves its crypto works.

_Alternatives:_ `@simplewebauthn/server` does the same checks but brings ten more packages (ASN.1 and X.509 for attestation formats we never ask for); `@oslojs/webauthn` only parses, leaving every check to us, and has no provenance.

_Alternatives:_ MCP elicitation (depends on the client, and an agent's client could answer it); a quote recorded by the agent (forgeable); a one-time code (works, but clunky every time). These stay out of scope or are a fallback.

### The signature covers the batch, not a session

When the user opens the summary, the page freezes the batch as JSON text, asks the server for a nonce and computes the WebAuthn challenge `SHA-256(nonce ‖ batch text)`, so the Confirm click calls the passkey prompt directly (Safari drops a user gesture across an `await`). The server takes the nonce out of its store before checking anything, recomputes the challenge from the exact text received, verifies the assertion, and only then decodes that same text with a strict Schema and applies it. Signing the bytes that are applied leaves no canonical form to keep identical in two languages. A nonce is valid once, for 5 minutes; at most 32 are live. There are no cookies or sessions to steal. After applying, the page shows a receipt the server builds from what it decoded.

### Enrolment is the one terminal step

`review passkey add` needs an interactive terminal without an agent marker, as approvals do today. It opens `http://localhost:<port>/<token>/enrol#<one-time code>` in the browser, printing the address only when no browser can be opened. The code lives 5 minutes and works once. Once a passkey registers, the command shows its authenticator (by AAGUID) and time and asks the user to confirm through the same dialog approvals use; only a confirmed passkey can sign. A code an agent read off the screen and used first leaves a passkey the user sees and refuses. Chrome's virtual-authenticator AAGUID is refused (a deterrent, not a guarantee). An agent can start `review serve` and open pages, but it can't mint an enrolment code.

### One implementation for the page and the CLI

Each page action calls the same operation the CLI command runs (`script approve`, `post review`, `attempt pick`, `beat set`, `caption fix` and so on) with a `Decider` in its context. Only the signature module mints a page Decider, into a module-private `WeakSet` that `requireUser` and `confirmByUser` check at run time; each one is bound to one item (command and post), and the passkey touch stands in for the confirmation dialog. The operation records `via: "page"` with the passkey id and batch id (`via`, since `source` already means generated or imported on history lines). Validation, locks, freshness and history stay identical. Nothing in `apps/mcp` imports the page's apply.

### Stale batches are refused whole

Every item carries the version of what it decides on: the script's hash and prompts, the draft's hash, the carousel's render id, or the attempt and the beat's current image. A post's `revision` isn't used: it goes up with every attempt recorded, so pick batches would go stale while images arrive. The page's apply takes, in slug order, each post's images lock and then its post lock (the order `attempt pick` uses), through locks that let the operations' own locking pass through. Under them it checks every item's version and runs every item's own checks before writing anything; edits run before decisions, so "rewrite and approve" is one touch. Any mismatch: nothing is applied, and the page reloads the changed parts with the user's unsent choices kept. Outbox syncs run after the locks are released.

### `review wait` and notifications

Every applied batch appends a line to the data folder's `review/events.jsonl` (sequence number, time, posts, passkey id). `review wait` reads from `--since <seq>` (by default, the end when it starts), filtered by `--post` or `--day`, polling every 250 ms. It ends on the first match (exit 0, each matching post's decisions, notes and next steps, read from `post.json` rather than trusted from the event line), on `--timeout` (exit 0, `status: "pending"` and the `since` to call again with) or on Ctrl-C. The timeout defaults to 30 minutes on the CLI and 50 seconds over MCP, so a client's time limit never cuts a call short.

While a page is served, a desktop notification says when new items reach the inbox ("3 decisions wait for you"), since that is when the user is away from the page. Notifications go through `osascript` on macOS (no click action: clicking one opens Script Editor), `notify-send` on Linux and a PowerShell toast on Windows. Each is best effort, and `doctor` warns when none is found.

### `review serve` from an agent

`review serve` is an operation of the CLI app, on the CLI and over MCP. It keeps one server per process: over MCP the server lives as long as the MCP server, and calling again returns the same address with the new selection added; on the CLI it prints the address and serves until Ctrl-C. `post watch` stays as an alias for one release.

### What this guards against

An agent that uses shorts-studio's own surfaces (the CLI, MCP tools, the page, or a browser it drives without the user's fingerprint or PIN) can't record a decision. Two residual risks are accepted and documented: an agent driving the user's own browser can rewrite the page's summary before the user touches the passkey (the receipt and `post show`'s `via: page` make a wrong record visible), and an agent with the user's file access can edit `post.json` or `passkeys.json` directly, as it can today.


## Risks / Trade-offs

- [The user approves a batch they didn't read, because an agent filled the page] → The page lists every item in the batch above the confirm button, notes the user didn't type on this page are listed apart, and the receipt after submitting comes from the server.
- [An agent drives the user's real browser and triggers the passkey prompt] → It still needs the user's fingerprint or PIN on the OS prompt. The summary above the button shows what that touch signs.
- [Some browsers or OSes have no platform passkey] → A security key works, and so does the terminal fallback.
- [Two writers on one post: page and agent] → Version checks and the post's lock. A refused batch keeps the user's choices.
- [Removing "the page can't decide" weakens a reviewed safety rule] → The removal is explicit in the agent-interface delta, and the new rule is narrower: no record without a fresh, enrolled, user-verified signature over exactly that batch.


## Migration Plan

- `post watch` stays as an alias of `review serve` for one release, printing the new name.
- `openspec/config.yaml`'s context line ("decisions … are CLI-only") becomes "decisions … are CLI-only or signed on the review page".

- Rollback: page decisions can be turned off with `review.pageDecisions: false` in `config.json`, which leaves the page as it was (notes only). It is read on each submission.
- Posts gain optional `via`, `passkey` and `batch` fields. Older binaries read them but refuse to write such a post (exact decode); the CHANGELOG says so.

## Open Questions

Settled with the user on 2026-12-11: the library (`@passwordless-id/webauthn`), how `review wait` ends, when notifications fire, and one touch with a receipt rather than a second dialog. Still to check by hand: Safari's WebAuthn on `http://localhost`.
