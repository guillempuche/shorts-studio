# Tasks

Tests sit next to the module they test and follow the test-bdd skill: in-memory fakes at the boundary, GIVEN/WHEN/THEN.

## 1. The review page serves an inbox

- [ ] 1.1 Rename `post watch` to `review serve` (alias kept, printing the new name), allowed from an agent's shell and over MCP, opened at `http://localhost:<port>` while bound to 127.0.0.1; verify the `Host` and token tests still refuse other sites, and `--json` returns the address
- [ ] 1.2 Build the inbox of waiting scripts, drafts, attempts and carousels across the served posts; verify a day with one script and one draft lists exactly those
- [ ] 1.3 Show scripts with prompts, worlds and reference pictures, and attempts side by side for multi-select; verify with the page's own tests and a screenshot check in the verify skill

## 2. Passkeys and signed decisions

- [ ] 2.1 Add the WebAuthn server library and `review/passkeys.json` (public keys only); verify `pnpm install` and the licence check pass
- [ ] 2.2 `review passkey add|list|remove`, with `add` refusing without a terminal or with an agent marker and minting a 5-minute one-time enrolment code; verify an agent shell can't enrol and an expired code enrols nothing
- [ ] 2.3 Nonce plus batch-hash challenges, one-time and 5 minutes, with user verification required; verify a replayed, altered, expired or unenrolled assertion records nothing
- [ ] 2.4 Route page decisions through the same operations as `script approve`, `post review`, `attempt pick|reject` and `carousel review`, recording `source: "page"` and the passkey id; verify each decision from the page equals its terminal result, and MCP lists no decision tool
- [ ] 2.5 Refuse stale batches whole, by post and draft version, under each post's lock; verify a render during review refuses the batch and keeps the user's choices
- [ ] 2.6 Show the terminal command when the page can't sign; change the `needs-approval` fix text to name both routes; update `openspec/config.yaml`'s context line; verify the fallback test and the fix text

## 3. Edits on the page

- [ ] 3.1 Signed edits of the script, hook, beat prompts and caption words, through `script set`, `beat set` and `caption fix`; verify an edited prompt stays approved and its image goes out of date
- [ ] 3.2 Allow signed caption edits after the draft's approval; verify a terminal-less agent still can't edit an approved draft's captions

## 4. Telling the agent

- [ ] 4.1 Append applied batches to `review/events.jsonl`; `review wait` with `--post`, `--day`, `--timeout`, and `review_wait` returning `pending` over MCP; verify a submission ends a waiting command with its decisions and notes
- [ ] 4.2 Desktop notifications per OS, best effort, with a `doctor` warning when none is available; verify with a fake notifier in tests
- [ ] 4.3 Document the review flow (enrol once, the agent sends a link, one touch per batch, the terminal fallback) in `docs/getting-started.md` and the make-shorts skill; verify `pnpm check-links` and the skills sync check

## 5. Integration

- [ ] 5.1 Run the verify skill end to end in the sandbox: approve on the page with a test passkey, review on the page, `review wait` wakes; verify the PR's `## Verification` section records it
- [ ] 5.2 Run every gate: `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links`, `openspec validate --all --strict`, `nix build .#default`

## Workflow follow-up

- Archive the change after review, then check `openspec/specs/` holds the merged requirements.
- A later change: the page on a phone over the local network (a trial of Caddy and Tailscale Serve).
