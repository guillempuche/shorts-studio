# Design

## Context

The CLI and MCP are built from one operation registry (`packages/usecases/src/operation.ts`). The CLI adds batch flags to every operation with a required `post` (`isBatchable`, `apps/cli/src/cli.ts`) and holds the "dry run first without `--yes`" rule itself. MCP runs every tool confirmed (`apps/mcp/src/mcp.ts`). `requireUser` (`packages/usecases/src/inputs.ts`) guards the user's decisions with a terminal check and `AGENT_MARKERS` (`packages/providers/src/node.ts`).

## Decisions

**Per-post parameters, declared per operation.** `Operation.perPost` lists the parameters whose values belong to one post. The CLI refuses them, with `usage`, when posts are picked by `--day` or `--in-stage`, or when `--post` names more than one post after removing repeats. It refuses even when a group selection matches one post, since the agent didn't name it. The check comes before any post is read. A parameter counts as given when it isn't undefined or false. Alternative: drop the batch flags from those commands. Rejected: "Unrecognized flag --day" teaches less, and conditional cases such as `cover render --at` need a per-parameter rule anyway.

## Per-post parameters

Every other param of a batchable op is shared (safe across posts); the guard test asserts this split for every batchable op that isn't `hints.readonly`, so a new, unclassified param fails the test.

| Operation                            | perPost                                                                              | Shared                               |
| ------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------ |
| script_set                           | text, file, hook                                                                     | —                                    |
| source_import                        | file                                                                                 | origin, kind                         |
| beat_set                             | beats, beat, prompt, moment, motion, characters, from                                | —                                    |
| image_generate                       | —                                                                                    | beat, reroll, model, try, experiment |
| image_import                         | beat, file                                                                           | —                                    |
| clip_import                          | beat, file, from, focus, hold                                                        | origin, sound                        |
| clip_animate                         | beat, prompt                                                                         | model, reroll                        |
| clip_remove                          | beat                                                                                 | —                                    |
| caption_fix                          | word, text, drop                                                                     | —                                    |
| caption_break                        | afterWord, join                                                                      | —                                    |
| copy_set                             | copy, from, hook, title, description, hashtags, cta                                  | platform                             |
| cover_render                         | at, beat, text                                                                       | platform, layout, force              |
| carousel_set                         | slides, from                                                                         | platforms                            |
| slide_set                            | slide, title, body, role, layout, focus, image                                       | —                                    |
| post_finalize                        | file                                                                                 | —                                    |
| post_publish                         | url, aiLabel                                                                         | platform                             |
| post_stats                           | views, likes, comments, shares, saves, follows, avgWatchSec, completedPct, stayedPct | platform, readOn                     |
| attempt_pick / attempt_reject (user) | attempt, reason                                                                      | —                                    |
| post_review (user)                   | note, beatNotes, noteAt, animate                                                     | decision                             |
| carousel_review (user)               | render, note, slideNotes                                                             | platform, decision                   |
| every other batchable op             | —                                                                                    | all                                  |

`post review --day today --decision approve` stays a batch (the user's evening flow); with a note it refuses.


`image generate --beat` stays shared: a spending batch shows every post's dry run before `--yes`, a beat a post doesn't have fails that post before anything is sent, and trying models on every post's first beat (`--beat 0 --try --model a,b --experiment x`) is a real use.

**One confirmation rule for both surfaces.** `confirm.ts` holds what the CLI did: run the dry run; when it can't go ahead, fail as the real run would; at $0, run for real unconfirmed; else fail `needs-confirmation`. The errors carry the estimate in their message and the dry run's next steps, so an MCP client, which gets the error alone, still has them. MCP spending tools that need `--yes` take `yes`; the handler strips it like `dryRun` and runs confirmed only with it (or for an operation with `needsYes: false`). `via` reaches the $0 real run. Alternative: a token from a recent dry run. Rejected: more state, and `--yes` already trusts the agent the same way.

**`yes` in a step's arguments.** The real-run step after a dry run puts `yes: true` last in its arguments, so its `cli` ends in `--yes` and its MCP call carries `yes`. `cliOf` loses its separate `yes` parameter. The step's note says it waits until the user has seen the estimate, which the `needs-confirmation` error names. `yes`, like `--yes`, is trusted, not enforced: the caps stay the hard limit.

**Decisions ask the person.** After the terminal and marker checks, the five decisions call `Context.confirmDecision(question)`. On macOS with no `SSH_CONNECTION` or `SSH_TTY`, it shows a dialog with `osascript`, the question passed as an argument (never inside the script), Cancel as default, giving up after 5 minutes. Elsewhere, or when the dialog can't open, it asks on stderr for a typed `yes` on stdin. The CLI asks once per run, naming every post of a batch. `post watch` doesn't ask. Codex's `CODEX_SANDBOX` and `CODEX_SANDBOX_NETWORK_DISABLED` join `CLAUDECODE`: a marker set in only some of an agent's modes only adds refusals.

## Risks

- MCP clients that spent without `dryRun` now get `needs-confirmation`. In this repo's Claude Code settings, which ask before each paid tool, that's one more prompt per spend.
- The typed prompt is no wall against an agent with a pseudo-terminal, Codex in full-access mode sets neither marker as far as is known, an agent typing into the user's own terminal can't be told apart, and an agent with computer use could click the dialog. The dialog is the wall on a Mac at its screen.
