# Make a post's images in Midjourney by hand

Builds on: nothing

## Why

Many users find Midjourney's images the best, and they already pay for it. But Midjourney has no API, and its terms forbid automating it: "You may not use automated tools to access, interact with, or generate Assets" ([Terms of Service §1](https://docs.midjourney.com/hc/en-us/articles/32083055291277-Terms-of-Service); [Community Guidelines, rule 4](https://docs.midjourney.com/hc/en-us/articles/32013696484109-Community-Guidelines)). So it can't be a provider. Today a user who wants its images rewrites each prompt by hand, then runs `image import` once per beat with a beat number. That import:

- keeps the prompt, the user's Midjourney name and any phone GPS inside the copy;
- doesn't count the image as made by AI when the post is published;
- puts every import in one `none` row of `attempt report`.

A manual round trip can be nearly as easy as `image generate`, without shorts-studio or its agent ever touching Midjourney.

## What Changes

- **`image export --for midjourney`** writes one ready-to-paste prompt per beat:
  - What it contains: the beat's prompt, its characters' traits, the world's style and the brand's suffix, then `--no` with the world's avoid list, `--ar 9:16` and `--v 9`.
  - What to upload with it: the character pictures and world pictures, copied under short names into the post's `midjourney/` folder, plus how to carry on from the beat before.
  - The script must be approved first, as for `image generate`.
  - Every run says that Midjourney bills the user's own plan, outside shorts-studio's caps. Unless the user says they have Stealth mode, it also says that the images, and any photos of people uploaded, are public on Midjourney.
  - `--for` names the outside app. Each app is one adapter, and Midjourney is the first.
- **`image import` reads a folder.**
  - Without `--file`, it reads the Downloads folder (or `--from <folder>`) and finds this post's Midjourney downloads among unrelated files. It matches each to its beat by the prompt Midjourney writes into the file, else by the file's name. Nothing is renamed.
  - Files that almost match are listed with the command that settles them, and duplicates are skipped.
  - `--file F --beat N` works as today, and its output keeps `file`.
- **Midjourney images are recognised whichever route brings them.** They are checked (9:16, not animated, readable) and recorded as attempts with:
  - provider `midjourney` and model `midjourney-v<N>`;
  - made by AI;
  - billed by the user's plan;
  - the Midjourney job id.

  As a result, `attempt report --by model` compares them with FAL's models, and `post publish` asks about the AI label.
- **Every imported image loses its metadata, without being re-encoded.** That covers prompts, user names, GPS and camera data. Colour profiles and a JPEG's rotation are kept.
- **On the review page's board, each beat gets a "Copy for Midjourney" button** once the script is approved, on posts exported for Midjourney. Someone without a Midjourney account never sees it.
- **For someone without a Midjourney account, nothing changes.** `image generate` stays the default route, `post show` still suggests it, and the skills offer Midjourney only when the user brings it up.
- **A Downloads folder setting**, `SHORTS_DOWNLOADS_DIR`, falls back to the system's own folder. The worktree sandbox points it inside the sandbox, and `doctor` shows it.
- **The `make-shorts` and `storyteller` skills learn the route.** They also forbid the agent from opening, fetching or driving midjourney.com in any way, even when asked.

Out of scope:
- Any automation of Midjourney: no API wrapper, browser automation, bot, scraping or page fetch.
- ZIP files from Midjourney's bulk download, which must be unzipped first.
- Midjourney videos (`clip import` takes them).
- Importing for several posts in one run.
- `post show` choosing the Midjourney route as its next step.
- Cropping pictures that aren't 9:16.
- Other outside apps.

## Capabilities

### New Capabilities

- `midjourney-handoff`: the export, the folder import and its matching, what is recorded for a Midjourney image, the review page's copy button, the Downloads folder, and the rule that nothing drives Midjourney.

### Modified Capabilities

- `post-manifest`: an image made by AI elsewhere counts among a post's AI-made parts.
- `media-pipeline`: an imported image's content is checked further and its metadata is stripped.

## Impact

- **Schemas:** `post.json` gains `origin` on a beat's image, and attempt lines gain `origin`, `billed`, `jobId` and `index`. Run `pnpm schemas`. An older binary refuses to write to a post that has them.
- **Operations:** a new `image export`, and `image import` with `--from`, both in the `images` context. The parsers go in `packages/domain/src/images/`.
- **Changed elsewhere:**
  - reports (`attempt report`, `post report`'s models);
  - AI parts;
  - `world from`;
  - fork;
  - the review page's board;
  - `resolvePaths` and `doctor`;
  - `scripts/dev-sandbox.sh`.
- **Skills and docs:**
  - the skills `make-shorts` and `storyteller` (then `pnpm skills:sync`);
  - the docs `docs/providers.md`, `docs/architecture.md`, `docs/getting-started.md` and `docs/research/image-prompting.md`;
  - `CHANGELOG.md`.
- **Unchanged:**
  - spending, caps and the ledger (nothing here spends);
  - approvals;
  - keys;
  - how FAL images are made.
