# Worlds: the look of a post's pictures, apart from its brand

Builds on: nothing

## Why

A post's look has two homes today, and neither fits how stories are made:

- **One style for everything.** `brand.json` holds one `imagePrompt.suffix` for every image of every post. A story that cuts from a real place to a dream, or a user who tests one photo style a week, writes the style into every beat's prompt by hand. Changing it then needs the script approved again, and nothing records which style a post used.
- **Brand profiles are too big a unit.** A profile carries fonts, colours, voices and the style, and a post can't change it. Copying a profile per style means keeping fonts and voices in step by hand, and one post still can't hold two styles.
- **Nothing to say what to avoid.** Most image models take no negative prompt, so "no text, no logo" is repeated in every prompt.

While planning this, a money bug turned up that worlds would make far more likely. `post show` judges an image by its prompt, seed and pictures, but a plain `image generate` skips a beat only when a hash of the full prompt, brand style included, and the model still matches. So today a new brand suffix or a new configured model makes the next plain run pay for every image again, while `post show` calls them current.

## What Changes

- **A world** is a file in the data folder's `worlds/<name>.json` that any brand can use. It holds:
  - a style line added to every prompt, after the beat's prompt and before the brand's suffix;
  - an avoid list;
  - a preferred image model;
  - up to 4 style reference pictures in `worlds/<name>/`;
  - 1 to 3 test scenes, the prompts `world sample` always draws.
- **Choosing a world.** The brand names a default world (`defaultWorld`). `post create --world <name>` sets the post's world, and records the brand's default when none is given. `beat set` takes `world` per beat, so one post can cut from one world to another. With no world anywhere, prompts get the brand's suffix, as today.
- **Commands, on the CLI and MCP:**
  - `world add` (flags mirror the file, `--from-example`);
  - `world list`, `world show`, `world check`;
  - `world sample` (spends money, takes `--dry-run`, resumable);
  - `world from --post <slug> --beat <n>` (a kept image's style text, model and, where the model takes references, picture become a world);
  - `world import --file <notes.md>` (several worlds from a Markdown table).
  - A hand-edited file is checked by `world check` and `doctor`. No gate: worlds are made by whoever runs the CLI.
- **The avoid list on every model.** Where the model takes a negative prompt (`negativePrompt` in the models list), it's sent as one. Otherwise it's folded into the prompt as "no …" words. The dry run says which.
- **Approval.** `script approve` covers each beat's world and the reference pictures of every world in use, the way it covers characters. A beat moved to another world, or a world picture added, changed or removed, needs approving again.
- **Editing a world keeps the approval and the images already paid for.** `post show` says which beats were made with the world's older text or another model, and offers a reroll dry run.
- **The re-buy fix.** `image generate` decides whether a beat needs an image by the same rule as `post show`: prompt, seed and pictures. A new brand style, model or world style re-makes images only with `--reroll` or `--try`.
- **Comparing worlds:** `image generate --try --world a,b`, `attempt report --by world` and `post report --world <name>`.
- **The CLI ships 3 neutral example worlds** with no model in them. A user's own worlds stay in their data folder.

Not part of this change:
- a world's draft hints: motion speed, grade, grain, glow, cuts, and their CapCut export (`world-draft-looks`);
- decisions on the review page (`signed-review`);
- style references for clip models, training a style (LoRA), per-world budgets.

## Capabilities

### New Capabilities

- `image-worlds`: worlds as files, how a beat's world is chosen, what a world adds to an image request, and how worlds are made, checked, sampled and compared.

### Modified Capabilities

- `agent-interface`: worlds join the shared operations; a post keeps the world it was created with.
- `post-manifest`: posts, beats, approvals and attempts record their world; a plain image run makes nothing `post show` counts as current.

## Impact

- New domain schema `World` and a `Worlds` port with a file layer beside `Brands`. `brand.json` gains `defaultWorld`, and the models list gains `negativePrompt`.
- Affected commands:
  - `post create`, `beat set`, `script approve`;
  - `image generate` (prompt building, per-beat model, the skip rule, `--try --world`);
  - `attempt report`, `post report`, `post show`, `budget show`;
  - `doctor`, `schema show --name world`, `pnpm schemas`.
- The make-shorts and story-direction skills, `docs/getting-started.md`, `docs/architecture.md`, `docs/providers.md`.
