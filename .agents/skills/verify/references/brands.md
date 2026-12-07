# The brands flow

Read this when `pnpm verify:flows` prints `brands`: a change to brand profiles (`brands/<name>/brand.json`), how a post records its brand, or how a command on a post picks it. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only. Every picture and frame stays in `$SANDBOX`. Name the profiles `north` and `south`, never a real brand.

## 1. Two profiles in one data folder

1. Make a font no system has, as the look flow does (`renamedInter` in `packages/usecases/src/test/fonts.ts`), and `font add --file` it into the sandbox's `fonts/`.
2. Write `brands/north/brand.json` with that family for captions and titles, a dark text colour and a bright accent, and `brands/south/brand.json` with Inter, white text and another accent, each with the `$schema` line of `brand.json`.
3. `brand list`: `default`, `north` and `south`, each with its fonts and colours and 0 posts. `doctor`: a `fonts (north)` and a `fonts (south)` row, both ok.

## 2. A post for each

1. `post create --post north-demo --brand north` and `--post south-demo --brand south`: each result names its brand, and `post.json` has `"brand"`. `post create --post typo --brand nort`: exit 2, the fix names `north`, its first next step is the same call with `north`, and no folder is made. `post create --post plain` without `--brand`: a `brandNote` naming the profiles.
2. Give both posts audio, a transcript, beats and an image per beat as the cover flow does (`fake-services.sh`, `source import` of `tone.wav`, `audio transcribe`, `beat plan`, `image import` of `image.png`), and a hook (`script set --hook`; the approval is the user's, so build that state in memory if the walk needs it).
3. `draft render --day today --parallel 2`: both render. Extract the same moment of each draft (`ffmpeg -ss <t> -i draft.mp4 -frames:v 1 <brand>.png`) and look at them side by side: north's captions in its font and colours, south's in Inter and its own.
4. `cover render --platform instagram --at <t>` on each post: look at both covers side by side; each hook is in its brand's font and colours.
5. `brand list` again: each profile has 1 post.

## 3. The shell can't change a post's brand

1. `SHORTS_BRAND_LOOK_COLOURS_TEXT=#ff0000 draft render --post <north-demo> --force`: stderr names the variable as changing brand.json only; a frame shows north's colour, not red.
2. Break `brands/south/brand.json` (a word for `look.textSize`): `doctor` fails a `brand south` row naming the file; `post show --post <south-demo>` still runs; `image generate --post <south-demo> --dry-run` is stopped by the setting, without asking to restart the MCP server; north's post is not stopped by it.
3. Move `brands/south/brand.json` away: `post show --post <south-demo>` says `brandGone`, with restoring the file as the user's step; `draft render --post <south-demo>` exits 1 `not-found` naming the file. Put it back.

## 4. Spending by brand

With `fake-services.sh` started, spend a little on each post (`audio transcribe` above counts), then `budget show --by brand`: one row per brand, and today's rows add up to today's total.

## 5. Over MCP

`tools/list` has `brand_list`, and `post_create` takes `brand`. `tools/call post_create {"post":"mcp-demo","brand":"north"}` records north; with `"nort"` the error's first next step is the call with `north`. `tools/call brand_list` gives what the CLI's `--json` gives.
