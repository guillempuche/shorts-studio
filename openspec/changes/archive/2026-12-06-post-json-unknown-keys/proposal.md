# post.json names the keys it doesn't know

Builds on: nothing

## Why

`post.json` drops a key that no field takes. A hand-edited typo such as `"aiLable": "on"` on a published entry reads as no label, and the next command that writes the post deletes it without a word. `config.json` and `brand.json` already name such a key with the closest real one; `post.json` should too, and a command shouldn't throw the user's edit away.

## What Changes

- **Reading names unknown keys.** A key anywhere in a post (top level, beats, published entries, the carousel…) that no field takes is named with its path and the closest field, if one is close. The post is still read; a post without unknown keys reads exactly as today.
- **`post show`** lists them (`unknownKeys`), prints a warning line for each, and its `next` is the user's step to fix them.
- **`post list`** marks each post that has them, naming the keys.
- **`doctor` (`config check`, `config show`)** gets a `post keys` row that warns, naming each open post with unknown keys. It doesn't block.
- **Commands that change a post refuse it** while it has unknown keys, at the check where they refuse an archived post, before they reserve or write anything. The fix is the user's: rename or remove the key. A command already past that check (a paid image arriving, a render finishing) still saves, and that save drops a key added during the run, so nothing paid for is lost.

Out of scope: keeping unknown keys through a write, the `history.jsonl` lines, and posts that can't be read at all (they keep their current error).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `post-manifest`: unknown keys in `post.json` are named on read and block commands that change the post.
- `agent-interface`: `post show`, `post list` and the setup check report them.

## Impact

- `packages/domain` gets the walker that finds unexpected keys in a Schema issue, shared with the settings check in `packages/providers/src/node.ts`.
- `packages/usecases/src/post-store.ts` (read), `refuseArchived` (the first check), `post show`, `post list`, `config check`/`config show`.
- Output schemas of `post_show`, `post_list` gain optional fields; the Post, Config and Brand schemas don't change, so `pnpm schemas` has nothing to regenerate.
- No migration: posts written by commands have no unknown keys.
