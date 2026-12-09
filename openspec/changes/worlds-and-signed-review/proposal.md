# Worlds, and decisions signed on the review page

Builds on: renderer-text-layers

## Why

A post's look has two homes today, and neither fits how stories are made:

- **One style for everything.** `brand.json` holds one `imagePrompt.suffix` for every image of every post. A story that cuts from a real place to a dream, or a user who tests one photo style a week, writes the style into every beat's prompt by hand. Changing it then needs the script approved again, and nothing records which style a post used.
- **Brand profiles are too big a unit.** A profile carries fonts, colours, voices and the style, and a post can't change it. Copying a profile per style means keeping fonts and voices in step by hand, and one post still can't hold two styles.
- **Nothing to say what to avoid.** Most image models take no negative prompt, so "no text, no logo" is repeated in every prompt.

Decisions have the opposite problem. `script approve`, `post review`, `attempt pick` and `carousel review` refuse to run without the user's own terminal. That keeps an agent from deciding for the user, but more and more users only talk to an agent in a chat, and the agent is the only one running the CLI. They now have to open a terminal and type a command they never otherwise see. `post watch` already shows everything they need to judge a post, but it can't record a decision, and an agent can't start it.

## What Changes

**Worlds: the look of a post, apart from its brand**

- **A world** is a file in the data folder's `worlds/<name>.json` that any brand can use. It holds:
  - a style line added to every prompt (as `imagePrompt.suffix` is today) and an avoid list;
  - a preferred image model;
  - up to 4 style reference pictures;
  - draft hints: motion speed, a colour grade, grain or glow, and how its beats cut (hard cut, crossfade, dip to white);
  - 1 to 3 test scenes, the prompts `world sample` always draws.
- **Choosing a world.** The brand names a default world (`defaultWorld`). `post create --world <name>` sets the post's world, and `beat set` takes `world` per beat, so one post can cut from one world to another. With no world anywhere, prompts get the brand's suffix, as today.
- **Commands, on the CLI and MCP:** `world add` (flags mirror the file), `world list`, `world show`, `world check`, `world sample` (spends money, takes `--dry-run`), `world from --post <slug> --beat <n>` (a kept image's style text, model and picture become a world) and `world import --file <notes.md>` (several worlds from a Markdown table). A hand-edited file is checked by `world check` and `doctor`. No gate: worlds are made by whoever runs the CLI.
- **The avoid list on every model.** Where the model takes a negative prompt, it's sent as one. Otherwise it's folded into the prompt as "no …" words. The dry run says which.
- **Reference pictures are approved like characters' pictures.** `post show` lists the pictures each world sends, `script approve` covers them, and a changed picture needs approving again.
- **Editing a world keeps the approval and the images already paid for**, as a brand style change does today. `post show` says which beats were made with the world's older text and offers a reroll dry run. A change to the draft hints makes the draft out of date, which costs nothing to render again.
- **Comparing worlds:** `image generate --try --world a,b`, `attempt report --by world` and `post report --world <name>`.
- **The repo ships 2 or 3 neutral example worlds** under `examples/worlds/`. A user's own worlds stay in their data folder.

**Decisions on the review page, signed with a passkey**

- **`review serve`** replaces `post watch`'s terminal-only start: an agent may start it and hand the user its address. It still listens only on 127.0.0.1, with a token in the address. `post watch` stays as an alias.
- **An inbox of decisions.** Its first page lists everything waiting on the user across posts: scripts with their prompts and pictures, drafts, image and clip attempts, carousels. Each opens its review.
- **The page decides and edits.** It records approve, fix with notes, or reject for scripts, drafts and carousels, and picks or rejects attempts (several at once). It also edits the script, the hook, beat prompts and caption words.
- **One passkey touch per batch.** The user makes every choice, then confirms them together with a passkey (Touch ID, Windows Hello, a security key). Every decision and edit on the page needs that signature. Without one, nothing is recorded.
- **Enrolling a passkey stays in the terminal**: `review passkey add`, once per machine and browser, run by the user or by the installer. It's the one step an agent can never do for them.
- **The terminal route stays.** `script approve`, `post review`, `attempt pick|reject` and `carousel review` work as today. If the page can't sign, because no passkey is enrolled or the browser has none, it says so and shows the terminal command.
- **The agent hears back** through `review wait`, which an agent runs in the background and which ends when the user submits. Submitting also shows a desktop notification, and the decisions and notes are saved in the post either way, so `post show` lists them as next steps.
- **Still not on MCP.** No MCP tool records a decision. The page and the terminal are the only ways in.

Not part of this change:
- opening the page from a phone or another device (a later change, after a trial of Caddy and Tailscale Serve);
- an installed app with its own native prompt in place of the passkey;
- MCP elicitation as a way to approve;
- style references for clip models, and training a style (LoRA).

## Capabilities

### New Capabilities

- `image-worlds`: worlds as files, how a beat's world is chosen, what a world adds to an image request and to the draft, and how worlds are made, checked, sampled and compared.
- `review-decisions`: the review page's inbox, its signed decisions and edits, passkey enrolment, and how the agent learns of a submitted review.

### Modified Capabilities

- `agent-interface`: the user's decisions may come from the review page as well as the terminal; `post watch` becomes `review serve`, which an agent may start; worlds join brand settings.
- `media-pipeline`: image prompts carry the beat's world; the draft follows the world's motion speed, grade, grain and cuts.
- `post-manifest`: posts and beats record their world; decisions record where they came from and their signature.

## Impact

- New domain schema `World`, a `Worlds` port with a file layer beside `Brands`; `brand.json` gains `defaultWorld`.
- `post create`, `beat set`, `image generate` (prompt building, `--try --world`), `attempt report`, `post report`, `post show`, `doctor`, `schema show --name world`, `pnpm schemas`.
- The draft renderer: motion speed, grade, grain and transitions per beat.
- The review page server: the inbox, signed decision endpoints, WebAuthn on `localhost`, a `review wait` command, desktop notifications on macOS, Linux and Windows.
- The make-shorts and story-direction skills, `docs/getting-started.md`, and `openspec/config.yaml`'s context line saying decisions are CLI-only.
