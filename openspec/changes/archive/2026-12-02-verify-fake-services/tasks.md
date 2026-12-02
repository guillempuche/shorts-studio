# Tasks

## 1. Fakes

- [x] 1.1 `together-server.ts` runs on its own and prints its address, and reads the multipart `file` part as bytes; run that way, it answers with steady words over the upload's length (ffprobe), a 400 for audio it can't read; the tests' fixed answer stays
- [x] 1.1b One standalone runner for both fakes: a random token at `/.well-known/shorts-fake`, the address and token written to `--url-file` after listening, removed on any exit, an exit after `--idle-minutes` (default 120) without a request; no request headers logged
- [x] 1.2 Tests: words span the audio, a pause and a full stop every eighth word, an unreadable upload refused

## 2. Sandbox

- [x] 2.1 `dev-sandbox.sh` uses `<sandbox>/fakes/<id>.url` only when it holds exactly an `http://127.0.0.1:<port>` address and a token, and the listener there answers the token; the dead port otherwise, also without `curl`
- [x] 2.2 `scripts/dev-sandbox.test.ts`: the fake address used; the dead port for an environment address, a non-loopback address, `localhost`, a path, extra text, a missing file, a listener with another answer, and no `curl`

## 3. Verify skill

- [x] 3.1 `scripts/fake-services.sh`: refuse without `SHORTS_SANDBOX_DIR` or with a checkout's `.sandbox`; start both fakes, wait for their files, record `fakes.pid`; a fake that doesn't start leaves no file; step 6 stops only the listed fakes
- [x] 3.2 SKILL.md: source it in step 2, stop the fakes by process id in step 6; "real runs only against the dead port or a sandbox fake"; the gotcha about paid providers
- [x] 3.3 `scripts/verify-flows.ts`: the `provider` and `render` flows walk transcription and images through the fakes
- [x] 3.4 `.claude/settings.json`: `ask` rules for `image generate`, `audio transcribe` and `source transcribe` through `main.ts` and `pnpm cli`
- [x] 3.5 `pnpm skills:sync`

## 4. Docs

- [x] 4.1 `docs/providers.md` (running the fakes) and `docs/worktrees.md` (the sandbox's address rule)

## 5. Verify

- [x] 5.1 The verify skill on this change: with the fakes started, a sandbox post from the sample tone through `audio transcribe --dry-run`, `audio transcribe --yes`, `beat plan`, the user's own approval in their terminal, `image generate --dry-run` and `--yes`, `draft render`, with captions over the whole draft and a frame per beat looked at; `doctor` shows both fake addresses; without `fake-services.sh`, `audio transcribe --yes` fails before sending; after step 6, no fake is left running
