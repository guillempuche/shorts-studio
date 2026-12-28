# REVIEW.md

What a review of a change here checks first, on top of the rules in [AGENTS.md](AGENTS.md). Each rule comes from a mistake a review or a user really hit; the pull request or issue that taught it is in brackets.

Most people make their videos by chatting with an AI agent that follows what the commands answer. So ask of every change: would that agent, and the person it talks to, do the right thing at the first try?

## Always check

1. **Every next step, fix and error leads somewhere.** Take each one the change can print and follow it. The command is accepted in exactly that state, it is complete (`--post <slug>` included), and it has `nextSteps` an agent with only the MCP tools can call. The user is asked only for what is theirs: a decision, a payment, a file. (#28, #30, #36, #72, #78, issue 45)
2. **What the user is told before deciding is true.** Find the code that charges for it, or acts on it, and compare: the price, what is made again, what is lost. (#47, #78)
3. **Nothing is paid for twice, and nothing paid for is lost.** Follow an interrupted run, a retry, two runs at once and a provider's failure through the ledger and the saved request. Every place that lists work to do counts a paid request still waiting. (#1, #49, #72)
4. **The user's files keep what they held.** A write never drops fields it doesn't know, a cleanup deletes only what the tool made, and a crash never leaves half a file. (#19, #31, #57, #72)
5. **A rule lives once, in the context that owns it.** Look for the same condition worked out again elsewhere, above all in a context below the one it's about (`dependsOn` in `contexts.json`). The owner decides; the others read the answer. (#78)
6. **What a long-running process keeps is bounded and safe to share.** `mcp serve` and `review serve` can run for days: ask what makes a cached entry stale, what removes it, and whether one reader can change it for another. (#57, #65)
7. **Each new test can fail.** Name the mistake that would break it. Then look at the line that switches the change on: if removing it breaks no test, one is missing. A sample of someone else's format comes from a real file or their documentation, not from memory. (#28, #65, #72)
8. **It works on Windows, macOS and Linux.** No advice for another machine's shell or keychain, no test that relies on `/` in paths or on real time: Windows' clock ticks about every 15 ms. (#48, #51, #60, #72, #77)
9. **Comments, the changelog and docs say what the code does,** no more, in words someone new follows. (#29, #65, #78)

## How sure to be

- Read the callers before reporting. A finding needs a `file:line` and the input or state that triggers it. If you couldn't confirm it, say so.
- Read `openspec/changes/<change>/design.md` first. If it already weighed your idea, report it only with something it missed. What it says the code does is a claim: check it.
- When you can't tell what was intended, ask instead of guessing.

## What counts

- `important`: someone loses money, a file or a decision, is told something wrong, or gets stuck; or a rule now lives in two places.
- `nit`: names, wording, layout, a simpler way to the same result. Five at most, the most useful ones.
- A problem that was there before the change is reported apart, as `pre-existing`.

## Leave out

- What CI already checks: formatting, types, links, file headers, imports between contexts, and OpenSpec's form.
- Generated and copied files: `*.generated.ts`, `schemas/`, `.claude/skills/`, `docs/vendors/`, `pnpm-lock.yaml`, `flake.lock`, `openspec/changes/archive/`.
- Taste. If two versions are equally clear, keep the author's.
