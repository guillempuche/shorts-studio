# Decisions signed on the review page

Builds on: image-worlds

## Why

`script approve`, `post review`, `attempt pick` and `carousel review` refuse to run without the user's own terminal. That keeps an agent from deciding for the user, but more and more users only talk to an agent in a chat, and the agent is the only one running the CLI. They now have to open a terminal and type a command they never otherwise see. `post watch` already shows everything they need to judge a post, but it can't record a decision, and an agent can't start it.

## What Changes

- **`review serve`** replaces `post watch`'s terminal-only start: an agent may start it, on the CLI or over MCP, and hand the user its address (`http://localhost:<port>/<token>/`). It still listens only on 127.0.0.1, with a token in the address. `post watch` stays as an alias.
- **An inbox of decisions.** Its first page lists everything waiting on the user across posts: scripts with their prompts and pictures, drafts, image and clip attempts, carousels. Each opens its review.
- **The page decides and edits.** It records approve, fix with notes, or reject for scripts, drafts and carousels, and picks or rejects attempts (several at once). It also edits the script, the hook, beat prompts and caption words.
- **One passkey touch per batch.** The user makes every choice, then confirms them together with a passkey (Touch ID, Windows Hello, a security key). Every decision and edit on the page needs that signature. Without one, nothing is recorded.
- **Enrolling a passkey stays in the terminal**: `review passkey add`, once per machine and browser, run by the user. The new passkey works only after the user confirms it in the same dialog approvals use. It's the one step an agent can never do for them.
- **The terminal route stays.** `script approve`, `post review`, `attempt pick|reject` and `carousel review` work as today. If the page can't sign, because no passkey is enrolled or the browser has none, it says so and shows the terminal command.
- **The agent hears back** through `review wait`, which an agent runs in the background and which ends when the user submits. The decisions and notes are saved in the post either way, so `post show` lists them as next steps. While a page is served, a desktop notification tells the user when new decisions wait.
- **Still not on MCP.** No MCP tool records a decision. The page and the terminal are the only ways in.

Not part of this change:
- opening the page from a phone or another device (a later change, after a trial of Caddy and Tailscale Serve);
- an installed app with its own native prompt in place of the passkey;
- MCP elicitation as a way to approve;

## Capabilities

### New Capabilities

- `review-decisions`: the review page's inbox, its signed decisions and edits, passkey enrolment, and how the agent learns of a submitted review.

### Modified Capabilities

- `agent-interface`: the user's decisions may come from the review page as well as the terminal; `post watch` becomes `review serve`, which an agent may start.
- `post-manifest`: decisions record where they came from and their signature.

## Impact

- The review page server: the inbox, signed decision endpoints, WebAuthn on `localhost`, a `review wait` command, desktop notifications on macOS, Linux and Windows.
- The WebAuthn server library, `@passwordless-id/webauthn` (no dependencies, npm provenance), added in its own small commit first, with the flake's `pnpmDeps` hash.
- The make-shorts skill, `docs/getting-started.md`, and `openspec/config.yaml`'s context line saying decisions are CLI-only.
