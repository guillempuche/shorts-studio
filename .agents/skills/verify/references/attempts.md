# The attempts flow

Read this when `pnpm verify:flows` prints `attempts`: a change to how images are made, kept, compared, picked or archived. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only.

## 1. A post ready for images

Approving the script is the user's, so build the post in memory: a scratch `.ts` in `$SANDBOX` that runs `seedPost(ctx, "<date>-attempts", readyForImages())` from `packages/usecases/src/test/posts.ts`, with a context whose `paths.posts` is the sandbox's posts folder (`bin/shorts-studio doctor` shows it). `post show --post <slug>` then shows two beats with prompts and stage `assets`.

## 2. Against the dead port

Before starting the fakes: `image generate --post <slug> --beat 1 --model flux-schnell,flux-dev --try --dry-run` estimates two images and names both models. The same with `--yes` fails with `provider`, the sandbox's `ledger.jsonl` shows each reservation released, and `post history --post <slug>` lists no attempt.

## 3. Making and rerolling

Start `fake-services.sh`, check `doctor`, then:

1. `image generate --post <slug> --dry-run`, then `--yes`: `post history` shows one current attempt per beat, each with its model, seed and cost.
2. `image generate --post <slug> --beat 0 --reroll --yes` twice: `post history --beat 0` shows three attempts, the newest current; every file it names is there. Look at the three pictures.
3. `image generate --post <slug> --beat 1 --model flux-schnell,flux-dev --try --experiment walk --dry-run`, then `--yes`: beat 1 gets two tried attempts tagged `walk`, and `post show` still shows beat 1's first image. Running it again plans `skip` for both, at $0.
4. Several models without `--try` exit 2, naming `--try`.

## 4. The user's verdicts

`attempt pick --post <slug> --attempt <id>` and `attempt reject` refuse in the agent's shell with `needs-approval`: check that, then ask the user to run the pick in their own terminal (with `SHORTS_SANDBOX=1 SHORTS_SANDBOX_DIR=<the run's folder>` in front), or mark it `not walked: needs the user`. After the user's pick, `post history` marks the picked try current, and `image generate --post <slug> --yes` plans `skip` for that beat.

## 5. Report and archive

1. `attempt report --by model` and `--experiment walk`: attempts, kept and cost per kept per model; the picked try counts as kept.
2. `post archive --post <slug>` lists the files it removed: every attempt not kept and not shown. `post history` still lists them all, with `fileThere: false`.

## 6. Over MCP

`tools/list` has `post_history` and `attempt_report`, no `attempt_pick` or `attempt_reject`, `image_generate` takes `try` and `experiment`, and `post_archive` is marked destructive. `tools/call post_history` gives what the CLI's `--json` gives.

## 7. Merging the history on two machines

In `$SANDBOX/repo`: `git init`, a `.gitattributes` with `history.jsonl merge=union`, a `history.jsonl` with one line, commit. Clone it twice; in each clone add a different line and commit; push the first back, then pull it into the second. The merge ends without a conflict, and the file holds all three lines.
