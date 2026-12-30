# Tasks

- [x] 1.1 Ask through macOS, by our own program or `osascript`, one prompt at a time, with the wait and the off switch; verify `owner-prompt.test.ts`
- [x] 1.2 Build the Swift program into the macOS binary and check it there; verify `scripts/smoke-binary.ts`
- [x] 1.3 Confirm a batch with the Mac's yes, everything checked before and after; verify `signature.test.ts`, `prompt-words.test.ts` and `apply.test.ts`
- [x] 1.4 Send, warn and refuse over the page's routes; verify `routes.test.ts`
- [x] 1.5 Change the review page: one button for one choice, choices tied to their version, the warning, the closing words; verify `model.test.ts` and the page itself
- [x] 1.6 Fix the passkey page and tell it how it ended; verify `routes.test.ts` and the page in Firefox
- [x] 1.7 Turn the prompt off in the sandbox, CI and the smoke test, and rewrite verify's page steps
- [x] 1.8 Update `docs/architecture.md`, `docs/getting-started.md`, `AGENTS.md`, `openspec/config.yaml`, the setting's description and `changelog/computer-confirms.md`
- [x] 1.9 Review the diff for security and Effect v4 idiom, walk it with the verify skill, and run every check
- [x] 1.10 Read, check and record each post with its own brand on the page; verify `apply.test.ts`
- [x] 1.11 Name posts by title in the closing message, and let "Recorded" close by itself; verify the page itself
- [x] 1.12 Say what still waits after a confirmation, and that an edit isn't an approval; verify `model.test.ts` and the page itself
- [x] 1.13 The user confirms with Touch ID, cancels once and uses the password once, on sample posts at their Mac
- [x] 1.14 Tie an approval to all it records, keep each decision with its post in the Mac's words, and put the next step in every refusal; verify `apply.test.ts` and `prompt-words.test.ts`
- [x] 1.15 Close another program's prompt first, survive an emptied folder, and report a crashed program as one; verify `owner-prompt.test.ts`
- [x] 1.16 Tell agents that a Mac needs no passkey, in the make-shorts and storyteller skills; verify `pnpm skills:sync`
