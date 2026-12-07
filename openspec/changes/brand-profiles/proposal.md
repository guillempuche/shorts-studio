# Brand profiles: several brands from one data folder

Builds on: nothing

## Why

One data folder holds one `brand.json` (`packages/providers/src/node.ts` reads `<data>/brand.json`), so a user who makes posts for several brands or clients switches `SHORTS_DATA_DIR` or `SHORTS_BRAND_*` variables between posts. That splits the ledger and the caps across folders, and a post rendered again later can pick up whichever brand happens to be set.

## What Changes

- **Brands by name.** `brands/<name>/brand.json` in the data folder; `brand list` shows them. The data folder's own `brand.json` stays the default brand.
- **A post remembers its brand.** `post create --brand <name>` records it in `post.json`; every later command on that post uses that brand, whatever is set in the shell: `SHORTS_BRAND_*` variables change only the default brand. A post with no brand uses the default, as today, and nothing is migrated. A post whose profile file is gone stops on every command but `post show`, which says to restore it.
- **An unknown brand is refused** at `post create`, suggesting the closest name. Without `--brand` while profiles exist, the result says the post uses the default brand.
- **`voice add --brand <name>`** saves a voice in that profile's library.
- **Fonts and layouts stay shared** in the data folder's `fonts/` and `layouts/`; each brand's `look` names what it uses.
- **One ledger, one set of caps,** as today. `budget show --by brand` splits spending by the posts' brands.
- **`doctor`** checks every brand file against the Brand schema, and every profile's look (fonts, layout), naming the broken one.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: brand settings come from the post's recorded brand.

## Impact

- `packages/providers/src/node.ts` (settings layers) and a `Brands` port with a file layer, `post.json` schema (`brand`), `post create`, `brand list`, `voice add`, `budget show`, `doctor`, `pnpm schemas`.

Not part of this change: caps per brand, a brand per platform, and moving a post to another brand.
