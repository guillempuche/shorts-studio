## Context

`scripts/dev-sandbox.sh` points every paid provider at `http://127.0.0.1:9`, which refuses connections, and gives every key a fake value (`dev-sandbox.sh:100-106`). `bin/shorts-studio` sources it on every run in a worktree, and the verify skill's `sandbox.sh` sources it once for the shell. A paid command in the sandbox therefore always fails before sending.

Two local fakes exist for the tests:
- `packages/providers/src/test/together-server.ts` answers `POST /v1/audio/transcriptions` with a fixed two-word transcript, or none, or a refusal;
- `packages/providers/src/test/fal-server.ts` serves FAL's queue and returns colour cards drawn by ffmpeg. It already runs on its own and prints its address (`fal-server.ts:141-144`).

The providers read their address from `SHORTS_<ID>_URL` (`env.ts`), and `doctor` already warns when one is set (`addressChecks`).

## Goals / Non-Goals

**Goals:**
- Verify can run `audio transcribe` and `image generate` for real in the sandbox, against local fakes, and walk every flow after them.
- No real service can be reached and no real key read, whatever the environment holds.

**Non-Goals:**
- Speech recognition: the fake's words are placeholders.
- Fakes for providers that don't exist yet.
- Changing the permission prompts for paid commands.

## Decisions

### 1. The sandbox trusts a file it holds, not the environment

`dev-sandbox.sh` uses a fake only when `<sandbox>/fakes/<id>.url` holds exactly two lines, an `http://127.0.0.1:<port>` address and a 32-character hex token, and `curl --max-time 1 <address>/.well-known/shorts-fake` answers that token. Otherwise the provider gets the dead port, as today.

- **Why a file:** the environment can carry anything: a `SHORTS_TOGETHER_URL` left over from the main checkout, or a local proxy that adds a real key. The sandbox folder is created for the run and written only by `fake-services.sh`.
- **Why only `127.0.0.1`:** `localhost` goes through name resolution, and a host name or a path could lead elsewhere. A fake listens on `127.0.0.1` anyway.
- **Alternative rejected:** keep any loopback `SHORTS_<ID>_URL` from the environment. It needs no file, but a proxy on the loopback could forward to the real service, and the rule would be harder to state in the spec.

- **Why the token:** it proves the listener is this run's fake. A local proxy or gateway that adds a real key, another program that took the port after the fake exited, or a fake that stopped can't answer it, so none of them is ever used. Real money and keys stay protected by the fake keys and the missing Keychain account; the token makes sure requests reach only this run's fake.
- **Cost:** one localhost request per fake per `bin/shorts-studio` run, only when the file exists. No `curl` means the dead port.

Each fake writes its own file after it starts listening and deletes it when it exits, for any reason, so a file normally exists only while its fake runs.

### 2. Steady words over the whole audio

Run on its own, the Together fake reads the upload's `file` part as bytes (today it reads the body as text, which corrupts audio), writes it to a temporary file and measures it with `ffprobe`. It answers with neutral words (`one` … `eight`, repeated), 0.35 s apart, each 0.3 s long. A pause of 0.6 s and a full stop come after every eighth word. They run up to the audio's end. That gives caption groups, caption breaks at the pauses, and beats cut from words, the same shapes the tests' `steadyWords` uses. An upload ffprobe can't read gets a 400, which the provider reports as a refusal. In the tests the fake keeps its fixed transcript, so no existing test changes.

### 3. Both fakes, one script

`.agents/skills/verify/scripts/fake-services.sh` needs `SHORTS_SANDBOX_DIR` and refuses a checkout's own `.sandbox`, so fakes live only in a verify run's scratch folder. For each fake it deletes the old file, starts `node <id>-server.ts --url-file <sandbox>/fakes/<id>.url --idle-minutes 120` in the background, records its process id in `<sandbox>/fakes.pid`, and waits up to 10 s for the file. A fake that doesn't start leaves no file, so its provider stays on the dead port. Both fakes share one standalone runner: the token, the file, an exit after 120 minutes without a request, and removing the file on any exit. Step 6 stops only the listed processes whose command is a fake, then deletes `fakes/`.

### 4. The fake spend is recorded

Requests to a fake are reserved and recorded in the sandbox's own ledger at the models' prices, as real ones are. That walks the reservation and cap paths for real. The default caps ($5 a day) leave room for many fake transcriptions and images. Verify never raises a cap (AGENTS.md rule 5); a cap that stops a walk is a finding.

### 5. The prompts for paid commands stay, and cover every shell form

`.claude/settings.json` asks before `audio transcribe`, `source transcribe` and `image generate` run through `bin/shorts-studio`. This change adds the same asks for `node apps/cli/src/main.ts` and `pnpm cli`. MCP calls through `mcp serve` rely on the sandbox rule alone.

### 6. The script approval stays the user's

`image generate` needs an approved script. In a walk, the agent gives the user the exact approval command with the sandbox variables, and the user runs it in their own terminal. The agent never writes an approval into `post.json`.

## Risks / Trade-offs

- [The token is checked when a command starts] A command runs for minutes (image polling, a batch). If its fake crashes and another program takes that exact port meanwhile, later requests reach that program. → Unlikely on a random local port, and they carry only the fake key; the next command checks again.

- [The sandbox's safety boundary changes] → The rule only narrows from "dead port" to "dead port, or a `127.0.0.1` port the sandbox folder names". Tests cover an environment address, a non-loopback address, a host name, a path, a missing file and a stale file.
- [A fake that differs from the real service] → The fakes already back the providers' contract tests; the standalone Together mode only changes the words.
- [ffprobe missing outside the dev shell] → The fake runs only in verify, inside `nix develop`.

## Migration Plan

Merge guillempuche/shorts-studio#8 first: without it, `bin/shorts-studio` refuses to run after `sandbox.sh`, so no walk reaches the fakes. Archive parallel-worktrees first too: this change modifies its `dev-worktrees` requirement. No user-facing migration. Worktrees without `fakes/` behave as today.
