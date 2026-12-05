# The look flow

Read this when `pnpm verify:flows` prints `look`: a change to the brand's fonts, its look in `brand.json`, the layouts, or how either renderer draws from font files. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only. Every picture and frame stays in `$SANDBOX`.

## 1. A fresh install

1. `bin/shorts-studio doctor`: the `fonts` row is ok (captions, titles and body in Inter, shipped), the `layout` row names `bold-outline`, and the `ass fonts` row says libass draws Inter from a folder under the sandbox's cache, not a system font.
2. `font list`: Inter at 400 and 700 and Noto Color Emoji, each `shipped` under `OFL-1.1`; nothing missing or skipped.
3. `layout list`: the six shipped layouts. `layout check --name <each>` passes and writes one picture per size into the cache's `layout-check/`: look at every one (text inside its box, nothing cut off, emoji in colour).

## 2. A draft in the shipped Inter

A draft needs an approved script and images, so build the post in memory as the attempts walk does (`seedUpToDate` from `packages/usecases/src/test/posts.ts`, its images copied from `$SAMPLE/media`, a transcript with words and a hook), then:

1. `draft render --post <slug>` (ass, the default); extract the frames at a caption and at the hook. The captions are Inter, not Helvetica or Arial: compare with a frame from `main` if unsure.
2. `SHORTS_RENDER_TEXT=takumi draft render --post <slug> --force`: the same frames show the same words in the same place, in Inter; an emoji in the hook is in colour with Takumi, and left out by libass.

## 3. A brand font

1. Make a font no system has: a copy of `packages/providers/fonts/Inter-Bold.ttf` renamed to another five-letter family (`renamedInter` in `packages/usecases/src/test/fonts.ts`), written into `$SANDBOX/media`.
2. `font add --file <it>`: it lands in the sandbox's data folder `fonts/` as `<family>-700.ttf`. The same again exits 2 naming the file; with `--replace` it replaces it.
3. Write the sandbox's `brand.json` with `{ "look": { "fonts": { "captions": "<family>" }, "colours": { "accent": "#00e5ff" } } }`; `doctor`'s `fonts` row names it, from `fonts/`, and warns that it has no regular weight only if it lacks one.
4. `draft render --post <slug>` with each renderer: the draft renders again (the look changed); the frames show the brand font (its glyphs are Inter's, so check `post show`'s look hash changed and `doctor`'s `ass fonts` row names the brand family) and the accent colour on spoken words when `captions.highlight` is on.

## 4. What must fail

1. `brand.json` naming `"Lora"` for captions, with no Lora file: `draft render` and `layout check` exit 1 with `missing-tool`, naming Lora and `font add`; `doctor` fails the same way.
2. `look.captionLayout: "boxed"` with `render.text` ass: `doctor`'s `layout` row fails, saying to use Takumi; `draft render` exits 2. With `SHORTS_RENDER_TEXT=takumi` it renders: look at a frame (the words on rounded boxes).
3. A fork layout in the data folder's `layouts/`: one reusing `boxed` as its name and one whose title box takes one line. `layout list` names the first as a problem; `layout check --name <the second>` exits 1, naming the box, the size and the pixels over.
4. `font add --google Lora`: the sandbox points Google Fonts at the dead port, so it exits 1 with `provider`, and `fonts/` has no new file.
5. A config.json with `captions.font`: `doctor` says it moved to brand.json's `look.fonts.captions`.

## 5. Over MCP

`tools/list` has `font_list`, `layout_list` and `layout_check`, and no `font_add`. `tools/call layout_check` gives what the CLI's `--json` gives.
