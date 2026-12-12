# Tasks

Tests sit next to the module they test and follow the test-bdd skill: in-memory fakes at the boundary, GIVEN/WHEN/THEN.

## 1. The review page serves an inbox

- [x] 1.1 Rename `post watch` to `review serve` (alias kept, printing the new name), an operation of the CLI app allowed from an agent's shell and over MCP (one server per process), opened at `http://localhost:<port>` while bound to 127.0.0.1; verify the `Host` and token tests still refuse other sites, and `--json` returns the address and the count waiting
- [x] 1.2 Build the inbox of waiting scripts (with the character and world pictures to approve), drafts, untried or unjudged attempts and carousels across the served posts; verify a day with one script and one draft lists exactly those
- [x] 1.3 Show scripts with prompts, worlds and reference pictures, and attempts side by side as pick / reject / undecided groups; keep the user's choices in a state model the page's refresh re-renders from; verify the page's pure functions under Node and a screenshot check in the verify skill

## 2. Passkeys and signed decisions

- [x] 2.1 Add `@passwordless-id/webauthn` 2.5.0 (no dependencies, npm provenance, MIT) in its own commit with the flake's `pnpmDeps` hash, and `review/passkeys.json` (public keys only); verify `pnpm install --frozen-lockfile`, `nix build`, and an ES256 assertion verified under Node and in a Bun binary
- [x] 2.2 `review passkey add|list|remove`, with `add` and `remove` refusing without a terminal or with an agent marker, `add` minting a 5-minute one-time code, opening the browser without printing it, and keeping the passkey only once the user confirms it in the approval dialog; verify an agent shell can't enrol, an expired or used code enrols nothing, and an unconfirmed passkey can't sign
- [x] 2.3 Nonces (one-time, 5 minutes, at most 32 live, taken out before checking) and challenges over the exact batch text, with user verification, the exact origin, `domain: "localhost"` and the stored algorithm; `doctor` verifies a built-in test vector; verify a replayed, altered, expired, unenrolled, other-port or UV-less assertion records nothing
- [x] 2.4 Route page decisions through the same operations as `script approve`, `post review`, `attempt pick|reject` and `carousel review` with a runtime-checked page `Decider` bound to each item, recording `via: "page"`, the passkey id and the batch id; show the receipt; verify each decision from the page equals its terminal result, and nothing in `apps/mcp` imports the page's apply
- [x] 2.5 Refuse stale batches whole, by each item's version, under each post's images and post locks (re-entrant for the operations' own locking), with every item's checks run before any write and outbox syncs after the locks; verify a render during review refuses the batch and keeps the user's choices
- [x] 2.6 Show the terminal command when the page can't sign (no passkey, no browser support, `127.0.0.1`, switched off); the `needs-approval` fix names the page once a passkey is enrolled; `review.pageDecisions` switch; update `openspec/config.yaml`'s context line; verify the fallback test and the fix text

## 3. Edits on the page

- [x] 3.1 Signed edits of the script, hook, beat prompts and caption words, through `script set`, `beat set` and `caption fix`, applied before the batch's decisions and recording `via`; verify an edited prompt stays approved and its image goes out of date
- [x] 3.2 Allow signed caption edits after the draft's approval, reopening its review; verify a terminal-less agent still can't edit an approved draft's captions

## 4. Telling the agent

- [x] 4.1 Append applied batches to `review/events.jsonl`; `review wait` with `--post`, `--day`, `--since`, `--timeout` (30 min CLI, 50 s MCP), reading results from `post.json`, and `review_wait` returning `pending` with `since`; verify a submission ends a waiting command with its decisions and notes, and one made between two calls is returned
- [x] 4.2 Desktop notifications when new items reach a served inbox, per OS, best effort, with a `doctor` warning when none is available; verify with a fake notifier in tests
- [x] 4.3 Document the review flow (enrol once, the agent sends a link, one touch per batch, the terminal fallback, what it guards against) in `docs/getting-started.md`, `docs/architecture.md` and the make-shorts skill; verify `pnpm check-links` and the skills sync check

## 5. Integration

- [x] 5.1 Run the verify skill in the sandbox: the inbox, the refusals (unsigned, altered, replayed, other Host, no token), the fallback, `review_serve` and `review_wait` over MCP, `review passkey add` refused in the agent's shell; enrolling and signing with a real passkey and Safari are the user's, recorded as `not walked` with exact steps; verify the PR's `## Verification` section records it
- [x] 5.2 Run every gate: `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links`, `openspec validate --all --strict`, `nix build .#default`

## Workflow follow-up

- Archive the change after review, then check `openspec/specs/` holds the merged requirements.
- A later change: the page on a phone over the local network (a trial of Caddy and Tailscale Serve).
- A later change: third-party notices for the npm packages bundled into the release binary.
