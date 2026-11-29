# Tasks

## 1. Fonts

- [ ] 1.1 The data folder's `fonts/`; `font add --file` (refusing non-fonts and duplicates without `--replace`) and `font list`
- [ ] 1.2 `font add --google <family>`, CLI-only, each file written whole or not at all
- [ ] 1.3 Ship Inter and Noto Color Emoji; their licences in `NOTICE`; Inter as the default caption font
- [ ] 1.4 Takumi falls back through the brand's fonts, then the shipped ones; `doctor` warns about letters none can draw
- [ ] 1.5 ASS captions use the same files through ffmpeg's `fontsdir`; test whether libass still falls back to system fonts
- [ ] 1.6 Every drawing command fails with `missing-tool` when a named family has no file
- [ ] 1.7 Font files shared by several posts are written to a temporary file and renamed, under a lock in the data folder, so posts rendering at once never read half a file (moved from parallel-stories)
- [ ] 1.8 The draft's look hash covers the bytes of every font file the text could use, fallbacks included, cached so `post list` stays fast (moved here from renderer-text-layers 1.7)

## 2. Look

- [ ] 2.1 `look` in `brand.json` and `brand.schema.json`: fonts, colours, text size, corner radius
- [ ] 2.2 Read the old `captions.*` keys when `look` doesn't set them; `doctor` warns when both do
- [ ] 2.3 `doctor` checks that every font the look names has a file

## 3. Layouts

- [ ] 3.1 Layouts as templates that declare their text boxes
- [ ] 3.2 The starting set: `bold-outline`, `boxed`, `photo-bottom`, `photo-top`, `text-only`, `cover-hook`
- [ ] 3.3 Reference pictures for each layout, checked in tests
- [ ] 3.4 A fork's layouts in the data folder's `layouts/`, never with a shipped name; `layout check` with sample text in every size
- [ ] 3.5 The verify skill: a `look` flow with a sandbox `brand.json` and fonts that renders offline and checks the missing-font error and `layout check`; `font add --google` gets a URL override pointed at the dead port, or stays `not walked`
