# The computer confirms a decision

Builds on: nothing

## Why

Someone who only chats can't approve a script today. The review page takes a passkey, made first with a terminal command, and without one it gives them terminal commands. In test chats people got stuck there. One user keeps passkeys in a password manager that can't save one for the page, so they have no way to approve on it at all.

## What Changes

- **On a Mac with no passkey, the Mac asks.** They tick Approve and press one button; macOS asks for Touch ID, a paired Apple Watch or the Mac's password, in a window that says what is recorded. Nothing is set up first.
- **One choice needs no summary window.** Several choices keep it.
- **A choice belongs to what it was made on.** When the agent changes the script meanwhile, the tick is dropped and the page says so.
- **The page says when something else makes the Mac ask,** and two requests at once cancel each other.
- **The page that makes a passkey** says what it's for, shows its two steps, and says how it ended. When the browser refuses, it says what to do instead.
- **After confirming, the page sends them back to their chat.**
- **A post with its own brand is approved with that brand's voices.** The page used brand.json's, so the voice-over was refused after every approval there.

Not part of this change: Windows and Linux, the terminal's own confirmation, signing with a passkey, and what the agent offers over MCP (a later change makes it send the page first).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-decisions`: the Mac's own check as a second way to confirm, its limits, and the passkey page.
- `post-manifest`: what a decision confirmed by the Mac records.

## Impact

- Code: a prompt in `packages/kernel`, the review page's checks and routes, the page itself, and a small Swift program built with the macOS binary.
- `SHORTS_NO_OWNER_PROMPT` turns the prompt off. The sandbox, CI and the smoke test set it.
- Records keep their format: `passkey` holds `computer`, so older copies read them.
- `docs/architecture.md`, `docs/getting-started.md`, `AGENTS.md`.
