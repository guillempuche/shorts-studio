# Local fakes of the paid services for verify

Builds on: parallel-worktrees

## Why

The verify skill can't walk anything past a paid call. In the sandbox every paid provider's address is a dead port, so `audio transcribe` and `image generate` fail before sending, and every flow after them (captions from a transcript, beats cut from words, images, the draft) is either built by hand or marked `not walked`. PR #7 had to prove its caption timing with an integration test because no transcript could be made in the sandbox. Asking for real keys isn't the answer: verify must never spend money or touch the user's keys (AGENTS.md rules 1 and 5).

The repository already has local fakes of both services: `together-server.ts` for transcription and `fal-server.ts` for images. The tests use them. The FAL one can already run on its own. Nothing lets the sandbox use them.

## What Changes

- **A fake transcription service that fits the audio.** `together-server.ts` can run on its own, like `fal-server.ts`. Run that way, it answers each upload with words at a steady pace (0.35 s apart, a pause and a full stop every eight words) over the uploaded audio's whole length, measured with ffprobe. Captions, beats and highlights then cover the whole draft. The tests keep the fixed two-word answer they use today.
- **The sandbox trusts only fakes it started.** `scripts/dev-sandbox.sh` sends a paid provider's requests to a fake only when the sandbox folder holds `fakes/<id>.url` with an `http://127.0.0.1:<port>` address. Without that file, or with anything else in it, the provider stays on the dead port. A `SHORTS_<ID>_URL` from the environment is still replaced, as today. Keys stay fake and the Keychain still finds nothing.
- **The verify skill starts and stops the fakes.** A new `fake-services.sh` starts both fakes on free local ports, writes their addresses into the sandbox's `fakes/`, and records their process ids. Step 6 stops them. `doctor` then shows the fake's address in its existing `SHORTS_<ID>_URL` warning.
- **Verify walks paid commands against the fakes.** The skill's rule becomes: a spending command runs with `--dry-run` first, then for real only against the dead port or a sandbox fake. The `provider` and `render` flows say to walk transcription and images through the fakes. The sandbox ledger records the fake spend at the models' prices, which tests reservations and caps for real.
- **Docs:** `docs/providers.md` (fakes), `docs/worktrees.md` (the sandbox), the verify skill.

Not part of this change:
- fakes of services that don't exist yet (voice, music, clips): each provider's own change adds its fake;
- real transcription of the sample audio: the fake's words are placeholders, not speech recognition;
- the permission prompts in `.claude/settings.json` for `audio transcribe` and `image generate`: they stay, so the user still approves each paid-looking call;
- CI: the fakes run only where verify runs.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dev-worktrees`: "The sandbox SHALL make every paid provider unreachable" now allows a local fake that the sandbox itself started. This capability is added by parallel-worktrees, which must be archived first.

## Impact

- `scripts/dev-sandbox.sh` and its tests: the address rule. This is the worktree sandbox's safety boundary (blast radius in `.claude/git-workflow.md`).
- `packages/providers/src/test/together-server.ts`: standalone mode and steady words. Test-only code, left out of the Nix package.
- `.agents/skills/verify/` (`SKILL.md`, `scripts/fake-services.sh`) and its `.claude/skills/` copy; `scripts/verify-flows.ts` flow texts.
- No change to the CLI, the MCP server, the providers' code or the spend ledger.
